// Works out whether a product page says the product is in stock, and whether robots.txt lets
// Bellringer look. Bellringer only visits pages the store owner added.

const IN = /^(instock|instoreonly|onlineonly|limitedavailability|preorder|presale|in stock|in_stock|available)$/i;
const OUT = /^(outofstock|soldout|discontinued|backorder|madetoorder|out of stock|out_of_stock|oos|sold out|unavailable)$/i;
const word = (v) => String(v ?? '').trim().replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '');

/** "in", "out" or null for one availability value. */
export function availabilityOf(value) {
  const v = word(value);
  if (IN.test(v)) return 'in';
  if (OUT.test(v)) return 'out';
  return null;
}

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Every availability value in a page's JSON-LD (schema.org) data. */
function jsonLd(html) {
  const found = [];
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { try { data = JSON.parse(decode(m[1].trim())); } catch { continue; } }
    const walk = (x, depth = 0) => {
      if (!x || typeof x !== 'object' || depth > 12) return;
      if (Array.isArray(x)) { x.forEach((y) => walk(y, depth + 1)); return; }
      if (x.availability !== undefined) [].concat(x.availability).forEach((a) => found.push(a));
      for (const [k, v] of Object.entries(x)) if (k !== 'availability' && typeof v === 'object') walk(v, depth + 1);
    };
    walk(data);
  }
  return found;
}

/** The page's visible text, roughly: no tags, scripts or styles. */
export function pageText(html) {
  return decode(String(html).replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/**
 * Reads a product page. Returns { state: 'in' | 'out' | 'unknown', how }.
 * With soldOutText (such as "Sold out"), that text on the page means sold out, and none means in stock.
 * Without it, Bellringer reads the page's product data (schema.org), then its product tags.
 * When there are several variants, one in stock counts as in stock.
 */
export function readAvailability(html, { soldOutText = '' } = {}) {
  const page = String(html ?? '');
  if (soldOutText.trim()) {
    const has = pageText(page).toLowerCase().includes(soldOutText.trim().toLowerCase());
    return { state: has ? 'out' : 'in', how: `the words "${soldOutText.trim()}" ${has ? 'are' : 'aren\'t'} on the page` };
  }
  const ld = jsonLd(page).map(availabilityOf).filter(Boolean);
  if (ld.length) return { state: ld.includes('in') ? 'in' : 'out', how: 'the page\'s product data' };
  const micro = [...page.matchAll(/itemprop=["']?availability["']?[^>]*?(?:href|content)=["']([^"']+)["']|(?:href|content)=["']([^"']+)["'][^>]*?itemprop=["']?availability/gi)].map((m) => availabilityOf(m[1] ?? m[2])).filter(Boolean);
  if (micro.length) return { state: micro.includes('in') ? 'in' : 'out', how: 'the page\'s product data' };
  const meta = [...page.matchAll(/<meta[^>]+(?:property|name)=["'](?:product|og):availability["'][^>]*>/gi)].map((m) => availabilityOf((m[0].match(/content=["']([^"']+)["']/i) ?? [])[1])).filter(Boolean);
  if (meta.length) return { state: meta.includes('in') ? 'in' : 'out', how: 'the page\'s product tags' };
  return { state: 'unknown', how: 'the page doesn\'t say. Add the words your store shows when it\'s sold out, such as "Sold out".' };
}

/** Whether robots.txt lets this user agent visit the path. Follows the usual rules: the most specific group, the longest match. */
export function robotsAllows(robots, pathAndQuery, agent = 'Bellringer') {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of String(robots ?? '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const a = agent.toLowerCase();
  const mine = groups.filter((g) => g.agents.some((x) => x !== '*' && a.includes(x)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const r of use.flatMap((g) => g.rules)) {
    if (!r.path) continue; // "Disallow:" with nothing allows everything
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(pathAndQuery) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}

export class CheckError extends Error {}
export const USER_AGENT = 'Bellringer/1.0 (back-in-stock alerts; +https://github.com/amancollective/bellringer)';
const MAX_PAGE = 3 * 1048576;

async function getText(url, { fetch: doFetch, timeout }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await doFetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' }, redirect: 'follow', signal: ctl.signal });
    if (!res.body) return { status: res.status, text: '', type: '' };
    const chunks = [];
    let size = 0;
    for await (const c of res.body) { size += c.length; if (size > MAX_PAGE) break; chunks.push(c); }
    return { status: res.status, text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'), type: res.headers.get('content-type') ?? '' };
  } catch (e) {
    throw new CheckError(e.name === 'AbortError' ? 'The page took too long to load.' : `The page couldn't be reached: ${e.cause?.code ?? e.message}`);
  } finally { clearTimeout(timer); }
}

/**
 * Visits one product page. robotsCache is a Map of origin -> { text, at } kept between checks.
 * Returns { state, how } with state 'in', 'out', 'unknown' or 'blocked'.
 */
export async function checkProduct(product, { fetch: doFetch = fetch, robotsCache = new Map(), now = Date.now(), timeout = 15000 } = {}) {
  let url;
  try { url = new URL(product.url); } catch { throw new CheckError('That isn\'t a web address.'); }
  if (!/^https?:$/.test(url.protocol)) throw new CheckError('Only http and https pages can be checked.');
  let robots = robotsCache.get(url.origin);
  if (!robots || now - robots.at > 6 * 3600e3) {
    let text = '';
    try { const r = await getText(`${url.origin}/robots.txt`, { fetch: doFetch, timeout }); text = r.status >= 200 && r.status < 300 ? r.text : ''; } catch { text = ''; }
    robots = { text, at: now };
    robotsCache.set(url.origin, robots);
  }
  if (!robotsAllows(robots.text, url.pathname + url.search)) return { state: 'blocked', how: 'the store\'s robots.txt asks Bellringer not to visit this page. Use "Mark back in stock" or the restock hook instead.' };
  const page = await getText(url.href, { fetch: doFetch, timeout });
  if (page.status === 404 || page.status === 410) throw new CheckError('The page is gone (it answered "not found").');
  if (page.status === 429) throw new CheckError('The store asked Bellringer to slow down. It will try again later.');
  if (page.status >= 400) throw new CheckError(`The page answered with an error (${page.status}).`);
  if (page.type && !/html|text\/plain|xml/i.test(page.type)) throw new CheckError('That address isn\'t a web page.');
  return readAvailability(page.text, { soldOutText: product.soldOutText });
}
