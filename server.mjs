// Runs Bellringer.
//   /app/            your dashboard: products, sign-ups, the demand list and settings
//   /widget.js       the sign-up form for your store's sold-out pages
//   /w/p/<id>        a sign-up page, for stores that can't add a script
//   /u/<token>       a shopper's unsubscribe link
//   /hook/<secret>   tells Bellringer a product is back, from your store or another tool
// Settings:
//   PORT, HOST                 where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   BELLRINGER_PASSWORD        your password (needed when not on your own computer)
//   BELLRINGER_PUBLIC_URL      this server's address, such as https://alerts.your-store.com
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM   the mail server alerts are sent through
//   BELLRINGER_DATA_DIR        where everything is kept (default ./data)
//   BELLRINGER_TRUST_PROXY     set to 1 behind a proxy such as Render's
//   BELLRINGER_SECRET          signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, InputError } from './src/store.js';
import { appState, handle } from './src/api.js';
import { createWatcher } from './src/watcher.js';
import { sendMail, mailFromEnv } from './src/mail.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PAGE_CSP = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png', 'public.css', 'widget.js'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

/** A small page for shoppers: sign-up, thank you, unsubscribe. No scripts. */
function shopperPage(title, body, storeName) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><link rel="stylesheet" href="/public.css"></head><body><main class="box">${storeName ? `<p class="store">${esc(storeName)}</p>` : ''}${body}</main><p class="by">Alerts by Bellringer</p></body></html>`;
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: doFetch = fetch, send: sendOverride, sleep, gapMs, sendGapMs, autoStart = false } = {}) {
  const dir = dataDir ?? env.BELLRINGER_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const password = env.BELLRINGER_PASSWORD || '';
  const trustProxy = env.BELLRINGER_TRUST_PROXY === '1';
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const signupLimit = limiter({ max: 12, windowMs: 60 * 60e3, now });
  const hookLimit = limiter({ max: 120, windowMs: 60e3, now });
  const mail = mailFromEnv(env);
  const publicUrl = (env.BELLRINGER_PUBLIC_URL || '').replace(/\/+$/, '');
  const send = sendOverride ?? (mail ? (msg) => sendMail({ ...mail, fromName: store.settings.fromName || store.settings.storeName || undefined }, msg) : null);
  const unsubscribeUrl = (token) => `${publicUrl || 'http://localhost:8080'}/u/${token}`;
  const watcher = createWatcher(store, { fetch: doFetch, send: publicUrl || sendOverride ? send : null, unsubscribeUrl, now, sleep, gapMs, sendGapMs, log });
  const kick = () => { watcher.sendAlerts().catch(log); };

  const send_ = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const html = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': PAGE_CSP, 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    res.end(body);
  };
  const redirect = (res, to, status = 302) => { res.writeHead(status, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const s = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (s?.who === 'owner' && password && s.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readBody(req, max = 100000) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.'); chunks.push(c); }
    return Buffer.concat(chunks).toString('utf8');
  }
  async function readJson(req, max) {
    const b = await readBody(req, max);
    try { return JSON.parse(b || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }
  /** The widget runs on the store's own site. Only the store addresses in Settings may use it, or any site until you add one. */
  const cors = (req) => {
    const origin = String(req.headers.origin ?? '');
    const list = store.settings.origins;
    if (!list.length) return { 'Access-Control-Allow-Origin': '*' };
    return list.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };
  };
  const mailState = () => ({ ready: Boolean(send && (publicUrl || sendOverride)), from: mail?.from ?? '', smtp: Boolean(mail), publicUrl: Boolean(publicUrl) });
  const state = () => appState(store, { passwordSet: Boolean(password), publicUrl, mail: mailState() });
  const publicProduct = (id) => { const p = store.products.find((x) => x.id === id); return p ? { id: p.id, name: p.name, inStock: p.state === 'in' } : null; };

  async function shopper(req, res, url) {
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route.startsWith('/w/') && req.method === 'OPTIONS') { res.writeHead(204, { ...cors(req), 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' }); return res.end(); }
    if ((m = route.match(/^\/w\/products\/([a-f0-9]{12})$/)) && req.method === 'GET') {
      const p = publicProduct(m[1]);
      return send_(res, p ? 200 : 404, p ?? { error: 'Not found.' }, { ...cors(req), 'Cache-Control': 'public, max-age=60' });
    }
    if (route === '/w/signup' && req.method === 'POST') {
      const h = cors(req);
      if (store.settings.origins.length && !h['Access-Control-Allow-Origin']) return send_(res, 403, { error: 'This form isn\'t set up for this store yet.' }, h);
      const b = await readJson(req, 4000);
      if (b.website) return send_(res, 200, { ok: true, message: 'Thanks. We\'ll email you when it\'s back.' }, h); // a bot filled the hidden field
      if (!signupLimit.take(remoteOf(req))) return send_(res, 429, { error: 'Too many sign-ups from here. Try again in an hour.' }, h);
      if (!publicProduct(String(b.product ?? ''))) return send_(res, 404, { error: 'This product isn\'t set up for alerts.' }, h);
      const r = store.addSignup(String(b.product), b.email);
      if (r.inStock) return send_(res, 200, { ok: true, inStock: true, message: 'Good news: it\'s in stock right now.' }, h);
      if (!r.already) store.note('signup', b.product, `A shopper signed up for ${store.product(b.product).name}.`), store.save();
      return send_(res, 200, { ok: true, message: r.already ? 'You\'re already on the list. We\'ll email you when it\'s back.' : 'You\'re on the list. We\'ll email you once, when it\'s back.' }, h);
    }
    if ((m = route.match(/^\/w\/p\/([a-f0-9]{12})$/))) {
      const p = store.products.find((x) => x.id === m[1]);
      if (!p) return html(res, 404, shopperPage('Not found', '<h1>This page isn\'t here.</h1>', store.settings.storeName));
      const form = (msg = '') => shopperPage(`Tell me when ${p.name} is back`, `<h1>${esc(p.name)}</h1>${msg}${p.state === 'in' ? `<p>Good news: it's in stock now.</p><p><a class="btn" href="${esc(p.url)}">Go to the product</a></p>` : `<p>It's sold out right now. Leave your email and we'll tell you once, when it's back.</p><form method="post"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required><input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="btn" type="submit">Tell me when it's back</button></form><p class="small">We use your email for this one alert, then delete it.</p>`}`, store.settings.storeName);
      if (req.method === 'GET') return html(res, 200, form());
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'GET, POST' }); return res.end(); }
      const f = new URLSearchParams(await readBody(req, 4000));
      if (f.get('website')) return html(res, 200, shopperPage('Thanks', '<h1>Thanks.</h1>', store.settings.storeName));
      if (!signupLimit.take(remoteOf(req))) return html(res, 429, form('<p class="bad">Too many sign-ups from here. Try again in an hour.</p>'));
      let r;
      try { r = store.addSignup(p.id, f.get('email')); } catch (e) { if (e instanceof InputError) return html(res, 400, form(`<p class="bad">${esc(e.message)}</p>`)); throw e; }
      if (r.inStock) return html(res, 200, form());
      if (!r.already) { store.note('signup', p.id, `A shopper signed up for ${p.name}.`); store.save(); }
      return html(res, 200, shopperPage('You\'re on the list', `<h1>You're on the list.</h1><p>We'll email you once, when ${esc(p.name)} is back in stock.</p>${store.settings.storeUrl ? `<p><a class="btn" href="${esc(store.settings.storeUrl)}">Back to the store</a></p>` : ''}`, store.settings.storeName));
    }
    if ((m = route.match(/^\/u\/([a-f0-9]{24})$/))) {
      const s = store.signupByToken(m[1]);
      if (req.method === 'POST') {
        // A form press or a mail app's one-click unsubscribe. Either way the address is deleted.
        if (s) { store.removeSignup(s.id); store.note('unsubscribe', s.productId, 'A shopper unsubscribed.'); store.save(); }
        return html(res, 200, shopperPage('Unsubscribed', '<h1>You\'re unsubscribed.</h1><p>Your email address has been deleted. You won\'t hear from us about this product.</p>', store.settings.storeName));
      }
      if (!s) return html(res, 200, shopperPage('Unsubscribed', '<h1>You\'re not on any list.</h1><p>There\'s nothing to unsubscribe from. If you had an alert, it\'s been sent and your address deleted.</p>', store.settings.storeName));
      const p = store.products.find((x) => x.id === s.productId);
      return html(res, 200, shopperPage('Unsubscribe', `<h1>Unsubscribe?</h1><p>You asked to hear when ${esc(p?.name ?? 'a product')} is back. Unsubscribe, and your email address is deleted.</p><form method="post"><button class="btn" type="submit">Unsubscribe</button></form>`, store.settings.storeName));
    }
    if ((m = route.match(/^\/hook\/([a-f0-9]{32})$/)) && req.method === 'POST') {
      if (!hookLimit.take(remoteOf(req)) || !sameText(m[1], store.settings.hookSecret)) return send_(res, 404, { error: 'Not found.' });
      const b = req.headers['content-type']?.includes('json') ? await readJson(req, 20000) : Object.fromEntries(new URLSearchParams(await readBody(req, 20000)));
      const key = String(b.product ?? url.searchParams.get('product') ?? '');
      const p = store.products.find((x) => x.id === key || x.url === key);
      if (!p) return send_(res, 404, { error: 'No product with that id or address.' });
      const inStock = String(b.inStock ?? url.searchParams.get('inStock') ?? 'true') !== 'false';
      if (inStock && p.state !== 'in') { store.restock(p.id, 'your store said so'); kick(); }
      else if (!inStock) store.markSoldOut(p.id);
      return send_(res, 200, { ok: true, product: p.id, state: p.state, waiting: store.waiting(p.id).length });
    }
    return false;
  }

  async function routes(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-bellringer'] !== '1') return send_(res, 403, { error: 'Sign in from the app.' });
      if (!loginLimit.take(remoteOf(req))) return send_(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req);
      if (!password || !sameText(String(b.password ?? ''), password)) return send_(res, 401, { error: password ? 'That password isn\'t right.' : 'Set BELLRINGER_PASSWORD to sign in from another computer.' });
      return send_(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return send_(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return send_(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-bellringer'] !== '1') return send_(res, 403, { error: 'Changes must come from the app.' });

    if (route === '/api/state' && method === 'GET') return send_(res, 200, state());
    if (route === '/api/products' && method === 'POST') {
      const r = handle(store, method, route, await readJson(req));
      const checked = await watcher.check(store.product(r.data.id));
      return send_(res, 201, { ...state(), id: r.data.id, checked });
    }
    if ((m = route.match(/^\/api\/products\/([a-f0-9]{12})\/check$/)) && method === 'POST') {
      const p = store.product(m[1]);
      const checked = await watcher.check(p);
      kick();
      return send_(res, 200, { ...state(), checked });
    }
    if (route === '/api/test-email' && method === 'POST') {
      const b = await readJson(req);
      if (!send) throw new InputError('Mail isn\'t set up yet. Set SMTP_HOST and MAIL_FROM on the server.');
      const to = String(b.to ?? '').trim();
      try { await send({ to, subject: `Test from Bellringer for ${store.settings.storeName || 'your store'}`, text: 'This is a test. Back-in-stock alerts will come from this address.\n' }); } catch (e) { throw new InputError(e.message); }
      return send_(res, 200, { ok: true });
    }
    const r = handle(store, method, route, method === 'GET' || method === 'DELETE' ? {} : await readJson(req));
    if (r) {
      if (/\/restock$/.test(route)) kick();
      return send_(res, r.status, { ...state(), ...r.data });
    }
    return send_(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send_(res, 200, { ok: true });
      if (/^\/(w|u|hook)\//.test(url.pathname)) { if ((await shopper(req, res, url)) !== false) return; }
      if (url.pathname.startsWith('/api/')) return await routes(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') return redirect(res, '/app/');
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      if (url.pathname === '/widget.js' || url.pathname.startsWith('/fonts/')) { headers['Access-Control-Allow-Origin'] = '*'; headers['Cache-Control'] = 'public, max-age=300'; headers['Cross-Origin-Resource-Policy'] = 'cross-origin'; }
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send_(res, status, { error: status === 500 ? 'Something went wrong.' : e.message }, url.pathname.startsWith('/w/') ? cors(req) : {});
    }
  });
  if (autoStart) watcher.start();
  server.on('close', () => watcher.stop());
  Object.assign(server, { store, watcher, password, mailReady: mailState().ready });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer({ autoStart: true }); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Bellringer is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No BELLRINGER_PASSWORD set, so the dashboard only works from this computer.');
    if (!server.mailReady) console.log('  Alerts aren\'t being sent yet: set SMTP_HOST, MAIL_FROM and BELLRINGER_PUBLIC_URL.');
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
