import test from 'node:test';
import assert from 'node:assert/strict';
import { start, fakeShop, inStockPage, soldOutPage } from './helpers.js';
import { staticFile } from '../server.mjs';

const PUBLIC = { BELLRINGER_PUBLIC_URL: 'https://alerts.shop.example' };

test('without a password, only this computer can use the dashboard', async () => {
  const s = await start();
  try {
    assert.equal((await s.api('GET', '/api/state')).status, 200);
    assert.equal((await s.api('GET', '/api/state', undefined, { 'X-Forwarded-For': '203.0.113.9' })).status, 401);
    assert.equal((await s.api('PUT', '/api/settings', { storeName: 'x' }, { 'X-Bellringer': '' })).status, 403);
  } finally { await s.close(); }
});

test('with a password, you sign in first', async () => {
  const s = await start({ env: { BELLRINGER_PASSWORD: 'long enough password' } });
  try {
    assert.equal((await s.api('GET', '/api/state')).status, 401);
    assert.equal((await s.api('POST', '/api/login', { password: 'wrong' })).status, 401);
    assert.equal((await s.api('POST', '/api/login', { password: 'long enough password' })).status, 200);
    assert.equal((await s.api('GET', '/api/state')).status, 200);
  } finally { await s.close(); }
});

test('sold out, shoppers sign up, it comes back, and each gets one email', async () => {
  const shop = fakeShop({ pages: { '/products/mug': soldOutPage('Stoneware mug') } });
  const s = await start({ env: PUBLIC, fetch: shop.fetch });
  try {
    await s.api('PUT', '/api/settings', { storeName: 'Kiln & Co', storeUrl: 'https://shop.example' });
    const add = await s.api('POST', '/api/products', { name: 'Stoneware mug, ochre', url: 'https://shop.example/products/mug' });
    assert.equal(add.status, 201);
    assert.equal(add.data.checked.state, 'out');
    const id = add.data.id;
    assert.deepEqual((await s.visit('GET', `/w/products/${id}`)).data, { id, name: 'Stoneware mug, ochre', inStock: false });
    const a = await s.visit('POST', '/w/signup', { json: { product: id, email: 'Mia@Example.com' } });
    assert.equal(a.status, 200);
    assert.match(a.data.message, /on the list/);
    assert.equal(a.headers.get('access-control-allow-origin'), '*');
    assert.match((await s.visit('POST', '/w/signup', { json: { product: id, email: 'mia@example.com' } })).data.message, /already on the list/);
    assert.equal((await s.visit('POST', '/w/signup', { json: { product: id, email: 'not an email' } })).status, 400);
    const page = await s.visit('POST', `/w/p/${id}`, { form: { email: 'ravi@example.org' } });
    assert.match(page.data, /You're on the list/);
    let st = (await s.api('GET', '/api/state')).data;
    assert.equal(st.products[0].waiting, 2);
    assert.equal(st.demand[0].waiting, 2);
    // Nothing changes, nothing is sent.
    s.clock.t += 31 * 60e3;
    await s.server.watcher.tick();
    assert.equal(s.sent.length, 0);
    // The store restocks.
    shop.set('/products/mug', inStockPage('Stoneware mug'));
    s.clock.t += 31 * 60e3;
    const r = await s.server.watcher.tick();
    assert.deepEqual(r, { checked: 1, sent: 2 });
    assert.deepEqual(s.sent.map((m) => m.to).sort(), ['mia@example.com', 'ravi@example.org']);
    assert.equal(s.sent[0].subject, 'It\'s back: Stoneware mug, ochre');
    assert.match(s.sent[0].text, /Good news: Stoneware mug, ochre is back in stock at Kiln & Co/);
    assert.match(s.sent[0].text, /https:\/\/shop\.example\/products\/mug/);
    assert.match(s.sent[0].unsubscribe, /^https:\/\/alerts\.shop\.example\/u\/[a-f0-9]{24}$/);
    st = (await s.api('GET', '/api/state')).data;
    assert.equal(st.products[0].waiting, 0);
    assert.equal(st.stats.sentThisMonth, 2);
    assert.ok(st.signups.every((x) => /•••@/.test(x.email)), 'addresses are deleted once the alert has gone');
    // A second restock later sends nothing again.
    await s.server.watcher.tick();
    assert.equal(s.sent.length, 2);
    // While it's in stock, the form says so instead of signing anyone up.
    assert.equal((await s.visit('POST', '/w/signup', { json: { product: id, email: 'late@example.com' } })).data.inStock, true);
  } finally { await s.close(); }
});

test('unsubscribe asks first, then deletes the address; one-click works too', async () => {
  const shop = fakeShop({ pages: { '/p/apron': soldOutPage('Apron') } });
  const s = await start({ env: PUBLIC, fetch: shop.fetch });
  try {
    const id = (await s.api('POST', '/api/products', { name: 'Linen apron', url: 'https://shop.example/p/apron' })).data.id;
    await s.visit('POST', '/w/signup', { json: { product: id, email: 'ana@example.com' } });
    const token = (await s.api('GET', '/api/state')).data.signups[0].id;
    const ask = await s.visit('GET', `/u/${token}`);
    assert.match(ask.data, /Unsubscribe\?/);
    assert.equal((await s.api('GET', '/api/state')).data.signups.length, 1, 'opening the link changes nothing');
    assert.match((await s.visit('POST', `/u/${token}`)).data, /unsubscribed/);
    assert.equal((await s.api('GET', '/api/state')).data.signups.length, 0);
    assert.match((await s.visit('GET', `/u/${token}`)).data, /not on any list/);
  } finally { await s.close(); }
});

test('the restock hook and the dashboard button both send alerts', async () => {
  const shop = fakeShop({ robots: 'User-agent: *\nDisallow: /', pages: {} });
  const s = await start({ env: PUBLIC, fetch: shop.fetch });
  try {
    const add = await s.api('POST', '/api/products', { name: 'Pour-over set', url: 'https://shop.example/products/pour-over' });
    assert.equal(add.data.checked.state, 'blocked', 'robots.txt says no, so the page is never visited');
    const id = add.data.id;
    await s.api('POST', `/api/products/${id}/soldout`, {});
    await s.visit('POST', '/w/signup', { json: { product: id, email: 'a@example.com' } });
    const secret = (await s.api('GET', '/api/state')).data.settings.hookSecret;
    assert.equal((await s.visit('POST', '/hook/' + '0'.repeat(32), { json: { product: id } })).status, 404);
    const h = await globalThis.fetch(`${s.base}/hook/${secret}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ product: 'https://shop.example/products/pour-over' }) });
    assert.equal((await h.json()).state, 'in');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(s.sent.length, 1);
    await s.api('POST', `/api/products/${id}/soldout`, {});
    await s.visit('POST', '/w/signup', { json: { product: id, email: 'b@example.com' } });
    assert.equal((await s.api('POST', `/api/products/${id}/restock`, {})).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(s.sent.map((m) => m.to), ['a@example.com', 'b@example.com']);
  } finally { await s.close(); }
});

test('with store addresses set, only those stores can use the form', async () => {
  const shop = fakeShop({ pages: { '/m': soldOutPage('Mug') } });
  const s = await start({ env: PUBLIC, fetch: shop.fetch });
  try {
    const id = (await s.api('POST', '/api/products', { name: 'Mug', url: 'https://shop.example/m' })).data.id;
    await s.api('PUT', '/api/settings', { origins: 'shop.example, https://www.shop.example' });
    assert.deepEqual((await s.api('GET', '/api/state')).data.settings.origins, ['https://shop.example', 'https://www.shop.example']);
    const good = await s.visit('POST', '/w/signup', { json: { product: id, email: 'a@example.com' }, origin: 'https://www.shop.example' });
    assert.equal(good.headers.get('access-control-allow-origin'), 'https://www.shop.example');
    const bad = await s.visit('POST', '/w/signup', { json: { product: id, email: 'b@example.com' }, origin: 'https://elsewhere.example' });
    assert.equal(bad.status, 403);
    assert.equal(bad.headers.get('access-control-allow-origin'), null);
    const bot = await s.visit('POST', '/w/signup', { json: { product: id, email: 'c@example.com', website: 'spam' }, origin: 'https://shop.example' });
    assert.equal(bot.status, 200);
    assert.equal((await s.api('GET', '/api/state')).data.stats.waiting, 1, 'the hidden field caught the bot');
  } finally { await s.close(); }
});

test('settings and products are checked', async () => {
  const s = await start({ fetch: fakeShop().fetch });
  try {
    assert.equal((await s.api('PUT', '/api/settings', { interval: 2 })).status, 400, 'no checks more often than every 10 minutes');
    assert.equal((await s.api('POST', '/api/products', { name: 'x', url: 'file:///etc/passwd' })).status, 400);
    assert.equal((await s.api('POST', '/api/products', { name: '', url: 'https://shop.example/a' })).status, 400);
    const r = await s.api('POST', '/api/products', { name: 'Gone', url: 'https://shop.example/a' });
    assert.match(r.data.products[0].error, /gone/);
    assert.equal((await s.api('POST', '/api/products', { name: 'Again', url: 'https://shop.example/a' })).status, 400);
    assert.equal((await s.api('POST', '/api/test-email', { to: 'me@example.com' })).status, 200);
    assert.equal(s.sent[0].to, 'me@example.com');
  } finally { await s.close(); }
});

test('only the site folder is served, and the widget can load on other sites', async () => {
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/data/bellringer.json'), null);
  const s = await start();
  try {
    const w = await s.visit('GET', '/widget.js');
    assert.equal(w.headers.get('access-control-allow-origin'), '*');
    assert.match(w.data, /data-bellringer/);
  } finally { await s.close(); }
});
