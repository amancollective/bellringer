import test from 'node:test';
import assert from 'node:assert/strict';
import { readAvailability, robotsAllows, checkProduct, availabilityOf, USER_AGENT } from '../src/stock.js';
import { fakeShop, inStockPage, soldOutPage } from './helpers.js';

test('reads stock from schema.org product data, product tags and microdata', () => {
  assert.equal(readAvailability(inStockPage('Mug')).state, 'in');
  assert.equal(readAvailability(soldOutPage('Mug')).state, 'out');
  const variants = '<script type="application/ld+json">[{"@type":"Product","offers":[{"availability":"OutOfStock"},{"availability":"https://schema.org/InStock"}]}]</script>';
  assert.equal(readAvailability(variants).state, 'in', 'one variant in stock counts');
  assert.equal(readAvailability('<meta property="product:availability" content="oos">').state, 'out');
  assert.equal(readAvailability('<link itemprop="availability" href="https://schema.org/SoldOut">').state, 'out');
  assert.equal(readAvailability('<p>Hello</p>').state, 'unknown');
  assert.equal(availabilityOf('http://schema.org/PreOrder'), 'in');
  assert.equal(availabilityOf('BackOrder'), 'out');
});

test('the store\'s own sold-out words win when you give them', () => {
  const page = `${inStockPage('Mug')}<div class="badge">SOLD OUT</div>`;
  assert.equal(readAvailability(page, { soldOutText: 'Sold out' }).state, 'out');
  assert.equal(readAvailability('<script>var t="Sold out"</script><p>Add to cart</p>', { soldOutText: 'Sold out' }).state, 'in', 'words inside scripts don\'t count');
});

test('robots.txt is followed, with the most specific group and the longest rule', () => {
  const robots = 'User-agent: *\nDisallow: /checkout\nDisallow: /*?variant=\n\nUser-agent: Bellringer\nDisallow: /private\nAllow: /private/sale\n';
  assert.equal(robotsAllows(robots, '/private/x'), false);
  assert.equal(robotsAllows(robots, '/private/sale/mug'), true);
  assert.equal(robotsAllows(robots, '/checkout'), true, 'only Bellringer\'s own group applies');
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*?variant=', '/products/mug?variant=2'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow:', '/anything'), true);
  assert.equal(robotsAllows('', '/anything'), true);
});

test('a check says who it is, reads robots.txt once, and stops when asked not to visit', async () => {
  const shop = fakeShop({ robots: 'User-agent: *\nDisallow: /hidden/', pages: { '/products/mug': soldOutPage('Mug'), '/hidden/mug': inStockPage('Mug') } });
  const cache = new Map();
  assert.equal((await checkProduct({ url: 'https://shop.example/products/mug' }, { fetch: shop.fetch, robotsCache: cache })).state, 'out');
  assert.equal((await checkProduct({ url: 'https://shop.example/products/mug' }, { fetch: shop.fetch, robotsCache: cache })).state, 'out');
  assert.equal(shop.visits.filter((v) => v.path === '/robots.txt').length, 1);
  assert.equal(shop.visits[1].agent, USER_AGENT);
  const blocked = await checkProduct({ url: 'https://shop.example/hidden/mug' }, { fetch: shop.fetch, robotsCache: cache });
  assert.equal(blocked.state, 'blocked');
  assert.ok(!shop.visits.some((v) => v.path === '/hidden/mug'), 'the page was never visited');
  await assert.rejects(checkProduct({ url: 'https://shop.example/gone' }, { fetch: shop.fetch, robotsCache: cache }), /gone/);
});
