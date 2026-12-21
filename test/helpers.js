import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';

/** A pretend online store. pages maps a path to its HTML; robots is its robots.txt. */
export function fakeShop({ robots = '', pages = {} } = {}) {
  const visits = [];
  const fetch = async (url, opts = {}) => {
    const u = new URL(url);
    visits.push({ path: u.pathname, agent: opts.headers?.['User-Agent'] });
    const body = u.pathname === '/robots.txt' ? robots : pages[u.pathname];
    const status = body === undefined ? 404 : 200;
    return { status, ok: status === 200, headers: new Headers({ 'content-type': u.pathname === '/robots.txt' ? 'text/plain' : 'text/html' }), body: [Buffer.from(body ?? 'not found')] };
  };
  return { fetch, visits, pages, set: (p, html) => { pages[p] = html; } };
}

export const inStockPage = (name) => `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"${name}","offers":{"@type":"Offer","price":"28.00","availability":"https://schema.org/InStock"}}</script></head><body><h1>${name}</h1><button>Add to cart</button></body></html>`;
export const soldOutPage = (name) => inStockPage(name).replace('InStock', 'OutOfStock').replace('Add to cart', 'Sold out');

export async function start({ env = {}, fetch, send } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bellringer-'));
  const clock = { t: Date.UTC(2027, 2, 10, 15, 0) };
  const sent = [];
  const server = createServer({ env, dataDir, log: () => {}, now: () => clock.t, fetch, send: send ?? (async (m) => { sent.push(m); }), sleep: async () => {}, gapMs: 0, sendGapMs: 0 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(method, url, body, headers = {}) {
    const res = await globalThis.fetch(base + url, {
      method, redirect: 'manual',
      headers: { 'X-Bellringer': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  /** What a shopper's browser does: no cookie, no dashboard header. */
  async function visit(method, url, { form, json, origin } = {}) {
    const headers = {};
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (json) headers['Content-Type'] = 'text/plain';
    if (origin) headers.Origin = origin;
    const res = await globalThis.fetch(base + url, { method, redirect: 'manual', headers, body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : undefined });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.text(), headers: res.headers };
  }
  const close = () => new Promise((r) => { server.close(r); server.closeAllConnections(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { server, base, api, visit, clock, sent, dataDir, close };
}
