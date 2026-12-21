// Made from src/ by scripts/build-engine.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var disk = new Map();
var nodeFs = {
  mkdirSync: function () {},
  writeFileSync: function (f, data) { disk.set(f, data); },
  renameSync: function (a, b) { disk.set(b, disk.get(a)); disk.delete(a); },
  readFileSync: function (f) { if (!disk.has(f)) { var e = new Error('missing'); e.code = 'ENOENT'; throw e; } return disk.get(f); },
  rmSync: function (f) { disk.delete(f); },
};
var nodePath = {
  join: function () { return Array.prototype.slice.call(arguments).join('/'); },
  basename: function (p) { return String(p).split(/[\\/]/).pop(); },
  extname: function (p) { var b = nodePath.basename(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
};
var nodeCrypto = {
  randomBytes: function (n) {
    var a = crypto.getRandomValues(new Uint8Array(n));
    return { toString: function (enc) {
      if (enc === 'hex') return Array.from(a, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
      return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } };
  },
};
var process = { pid: 1 };
var mods = {};
mods.store = (function () {
// Products, sign-ups, the activity log and settings, kept in the data folder:
// bellringer.json for everything, config.json for settings.
const fs = nodeFs;
const path = nodePath;
const crypto = nodeCrypto;

class InputError extends Error {}
const newId = (n = 6) => crypto.randomBytes(n).toString('hex');
const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isEmail = (s) => /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(String(s ?? '')) && String(s).length <= 254;
/** m•••@gmail.com: what's kept of an address once its alert has gone. */
const maskEmail = (e) => { const [u, d] = String(e).split('@'); return `${u.slice(0, 1)}•••@${d ?? ''}`; };
const MIN_INTERVAL = 10;

function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}

const DEFAULT_SETTINGS = {
  storeName: '', storeUrl: '', fromName: '', interval: 30, origins: [],
  subject: 'It\'s back: {product}',
  message: 'Good news: {product} is back in stock at {store}. You asked us to tell you when it was.',
  hookSecret: '',
};

class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'bellringer.json');
    this.configFile = path.join(dir, 'config.json');
    const d = readJson(this.file, {});
    this.products = d.products ?? [];
    this.signups = d.signups ?? [];
    this.log = d.log ?? [];
    this.settings = { ...DEFAULT_SETTINGS, ...readJson(this.configFile, {}) };
    if (!this.settings.hookSecret) { this.settings.hookSecret = newId(16); this.saveConfig(); }
  }
  save() { writeJson(this.file, { products: this.products, signups: this.signups, log: this.log.slice(0, 300) }); }
  saveConfig() { writeJson(this.configFile, this.settings, 0o600); }
  iso() { return new Date(this.now()).toISOString(); }
  note(kind, productId, text) { this.log.unshift({ at: this.iso(), kind, productId: productId ?? null, text: line(text, 300) }); this.log.length = Math.min(this.log.length, 300); }

  product(id) { const p = this.products.find((x) => x.id === id); if (!p) throw new InputError('That product isn\'t here any more.'); return p; }
  waiting(productId) { return this.signups.filter((s) => s.productId === productId && s.status === 'waiting'); }

  static checkUrl(u) {
    let url;
    try { url = new URL(String(u ?? '').trim()); } catch { throw new InputError('Paste the product page\'s full address, starting with https://'); }
    if (!/^https?:$/.test(url.protocol)) throw new InputError('The product page needs an address starting with https://');
    if (url.username || url.password) throw new InputError('Leave the user name and password out of the address.');
    url.hash = '';
    return url.href;
  }

  addProduct({ name, url, soldOutText = '' }) {
    const n = line(name, 120);
    if (!n) throw new InputError('Give the product a name, as shoppers know it.');
    const href = Store.checkUrl(url);
    if (this.products.some((p) => p.url === href)) throw new InputError('That page is already here.');
    if (this.products.length >= 2000) throw new InputError('Bellringer can watch up to 2,000 products.');
    const p = { id: newId(), name: n, url: href, soldOutText: line(soldOutText, 60), state: 'unknown', how: 'Not checked yet.', error: '', lastCheck: null, lastChange: null, restockedAt: null, paused: false, alertPending: false, createdAt: this.iso() };
    this.products.push(p);
    this.save();
    return p;
  }
  updateProduct(id, b) {
    const p = this.product(id);
    if (b.name !== undefined) { const n = line(b.name, 120); if (!n) throw new InputError('Give the product a name.'); p.name = n; }
    if (b.url !== undefined) { const href = Store.checkUrl(b.url); if (this.products.some((x) => x !== p && x.url === href)) throw new InputError('That page is already here.'); if (href !== p.url) { p.url = href; p.state = 'unknown'; p.how = 'Not checked yet.'; } }
    if (b.soldOutText !== undefined) { p.soldOutText = line(b.soldOutText, 60); p.lastCheck = null; }
    if (b.paused !== undefined) p.paused = Boolean(b.paused);
    this.save();
    return p;
  }
  deleteProduct(id) {
    this.product(id);
    this.products = this.products.filter((p) => p.id !== id);
    this.signups = this.signups.filter((s) => s.productId !== id);
    this.save();
  }

  /**
   * Records what a check found. Going from sold out to in stock is a restock: everyone waiting
   * gets their alert. Returns true when that happened.
   */
  recordCheck(id, result) {
    const p = this.product(id);
    const before = p.state;
    p.lastCheck = this.iso();
    p.error = result.error ?? '';
    if (result.error) { this.note('error', p.id, `Couldn't check ${p.name}: ${result.error}`); this.save(); return false; }
    p.how = result.how;
    if (result.state !== before && result.state !== 'unknown') p.lastChange = this.iso();
    if (result.state !== 'unknown' || before === 'blocked') p.state = result.state;
    let restocked = false;
    if (before === 'out' && result.state === 'in') restocked = this.restock(id, 'the page shows it in stock');
    else if (before !== 'out' && result.state === 'out') this.note('soldout', p.id, `${p.name} is sold out. Shoppers can sign up for an alert.`);
    this.save();
    return restocked;
  }
  /** It's back: in stock, and everyone waiting is due an alert. */
  restock(id, why = 'you marked it back in stock') {
    const p = this.product(id);
    p.state = 'in';
    p.restockedAt = this.iso();
    p.lastChange = this.iso();
    const n = this.waiting(id).length;
    p.alertPending = n > 0;
    this.note('restock', p.id, `${p.name} is back in stock (${why}). ${n ? `${n} ${n === 1 ? 'shopper is' : 'shoppers are'} getting an alert.` : 'Nobody was waiting.'}`);
    this.save();
    return n > 0;
  }
  markSoldOut(id) {
    const p = this.product(id);
    if (p.state !== 'out') { p.state = 'out'; p.lastChange = this.iso(); p.how = 'you marked it sold out'; this.note('soldout', p.id, `You marked ${p.name} as sold out.`); }
    this.save();
  }

  /** A shopper asks to hear when it's back. Returns { signup, already, inStock }. */
  addSignup(productId, email) {
    const p = this.product(productId);
    const e = String(email ?? '').trim().toLowerCase();
    if (!isEmail(e)) throw new InputError('That email address doesn\'t look right.');
    if (p.state === 'in') return { inStock: true };
    const same = this.signups.find((s) => s.productId === productId && s.email === e && s.status === 'waiting');
    if (same) return { signup: same, already: true };
    if (this.waiting(productId).length >= 20000) throw new InputError('This list is full.');
    const s = { id: newId(12), productId, email: e, createdAt: this.iso(), status: 'waiting', tries: 0, error: '', sentAt: null };
    this.signups.push(s);
    this.save();
    return { signup: s };
  }
  signupByToken(token) { return this.signups.find((s) => s.id === token) ?? null; }
  /** Unsubscribe, or the owner removing a sign-up: the address is deleted. */
  removeSignup(id) {
    const s = this.signups.find((x) => x.id === id);
    if (!s) return false;
    this.signups = this.signups.filter((x) => x !== s);
    this.save();
    return true;
  }
  /** The alerts that are due, oldest sign-up first. */
  dueAlerts(limit = 100) {
    const due = new Set(this.products.filter((p) => p.state === 'in' && p.alertPending).map((p) => p.id));
    return this.signups.filter((s) => s.status === 'waiting' && due.has(s.productId) && s.tries < 3).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit);
  }
  /** After an alert goes, only a masked address is kept, for your counts. */
  markSent(id) {
    const s = this.signups.find((x) => x.id === id);
    if (!s) return;
    Object.assign(s, { status: 'sent', sentAt: this.iso(), email: maskEmail(s.email), error: '' });
    this.finishPending(s.productId);
    this.save();
  }
  markFailed(id, error) {
    const s = this.signups.find((x) => x.id === id);
    if (!s) return;
    s.tries++;
    s.error = line(error, 200);
    if (s.tries >= 3) { s.status = 'failed'; this.note('error', s.productId, `An alert to ${maskEmail(s.email)} couldn't be sent: ${s.error}`); }
    this.finishPending(s.productId);
    this.save();
  }
  finishPending(productId) {
    const p = this.products.find((x) => x.id === productId);
    if (p && !this.signups.some((s) => s.productId === productId && s.status === 'waiting' && s.tries < 3)) {
      if (p.alertPending) { const sent = this.signups.filter((s) => s.productId === productId && s.status === 'sent' && s.sentAt >= p.restockedAt).length; this.note('sent', p.id, `Sent ${sent} back-in-stock ${sent === 1 ? 'alert' : 'alerts'} for ${p.name}.`); }
      p.alertPending = false;
    }
  }

  setSettings(b = {}) {
    const s = this.settings;
    if (b.storeName !== undefined) s.storeName = line(b.storeName, 80);
    if (b.fromName !== undefined) s.fromName = line(b.fromName, 80);
    if (b.storeUrl !== undefined) s.storeUrl = b.storeUrl ? Store.checkUrl(b.storeUrl) : '';
    if (b.interval !== undefined) { const n = Number(b.interval); if (!Number.isInteger(n) || n < MIN_INTERVAL || n > 1440) throw new InputError(`Check every ${MIN_INTERVAL} to 1,440 minutes.`); s.interval = n; }
    if (b.subject !== undefined) { const v = line(b.subject, 150); if (!v) throw new InputError('The email needs a subject.'); s.subject = v; }
    if (b.message !== undefined) { const v = String(b.message ?? '').replace(/\r/g, '').trim().slice(0, 1500); if (!v) throw new InputError('The email needs a message.'); s.message = v; }
    if (b.origins !== undefined) {
      const list = (Array.isArray(b.origins) ? b.origins : String(b.origins).split(/[\s,]+/)).map((o) => String(o).trim()).filter(Boolean);
      s.origins = [...new Set(list.map((o) => { try { const u = new URL(o.includes('://') ? o : `https://${o}`); if (!/^https?:$/.test(u.protocol) || !(u.hostname.includes('.') || u.hostname === 'localhost')) throw new Error(); return u.origin; } catch { throw new InputError(`"${line(o, 60)}" isn't a store address.`); } }))].slice(0, 20);
    }
    if (b.newHook) s.hookSecret = newId(16);
    this.saveConfig();
  }
}

/** The alert email for one shopper. */
function alertEmail(settings, product, unsubscribeUrl) {
  const store = settings.storeName || 'our store';
  const fill = (t) => t.replace(/\{product\}/g, product.name).replace(/\{store\}/g, store);
  return {
    subject: fill(settings.subject),
    text: `${fill(settings.message)}\n\n${product.url}\n\nThis is the one email you asked for. If you'd rather not get alerts from ${store}, unsubscribe here: ${unsubscribeUrl}\n`,
  };
}

return { InputError, isEmail, maskEmail, MIN_INTERVAL, DEFAULT_SETTINGS, Store, alertEmail };
})();
mods.api = (function () {
/* The dashboard's JSON API, apart from sign-in and the work that visits pages or sends email.
   The server uses it, and so does the demo on GitHub Pages, which runs this same code in the
   browser with a pretend disk. */
const { InputError } = mods.store;

const ID = '([a-f0-9]{12})';
const R = (s) => new RegExp(`^${s.replace(/:id/g, ID).replace(/:sid/g, '([a-f0-9]{24})')}$`);

function appState(store, extra = {}) {
  const month = new Date(store.now()).toISOString().slice(0, 7);
  const count = (pid) => store.signups.filter((s) => s.productId === pid && s.status === 'waiting').length;
  const products = store.products.map((p) => ({ ...p, waiting: count(p.id), sent: store.signups.filter((s) => s.productId === p.id && s.status === 'sent').length }));
  return {
    products,
    signups: store.signups.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 1000),
    log: store.log.slice(0, 60),
    demand: products.filter((p) => p.waiting).sort((a, b) => b.waiting - a.waiting).map((p) => ({ id: p.id, name: p.name, waiting: p.waiting, state: p.state })),
    stats: {
      signupsThisMonth: store.signups.filter((s) => s.createdAt.startsWith(month)).length,
      sentThisMonth: store.signups.filter((s) => s.status === 'sent' && (s.sentAt ?? '').startsWith(month)).length,
      productsWaiting: products.filter((p) => p.waiting).length,
      waiting: store.signups.filter((s) => s.status === 'waiting').length,
    },
    settings: { ...store.settings },
    setup: { passwordSet: Boolean(extra.passwordSet), publicUrl: extra.publicUrl ?? '', mail: extra.mail ?? null, demo: Boolean(extra.demo) },
  };
}

/** Runs one API call. Returns { status, data }, or null if no route matches. */
function handle(store, method, route, body) {
  let m;
  const is = (verb, pattern) => method === verb && (m = route.match(R(pattern)));
  const ok = (status = 200, data = {}) => ({ status, data });
  const b = body ?? {};

  if (is('PUT', '/api/settings')) { store.setSettings(b); return ok(); }
  if (is('POST', '/api/products')) return ok(201, { id: store.addProduct(b).id });
  if (is('PUT', '/api/products/:id')) { store.updateProduct(m[1], b); return ok(); }
  if (is('DELETE', '/api/products/:id')) { store.deleteProduct(m[1]); return ok(); }
  if (is('POST', '/api/products/:id/restock')) { const p = store.product(m[1]); if (p.state === 'in' && !p.alertPending && !store.waiting(p.id).length) throw new InputError('It\'s already in stock, and nobody is waiting.'); store.restock(m[1]); return ok(); }
  if (is('POST', '/api/products/:id/soldout')) { store.markSoldOut(m[1]); return ok(); }
  if (is('DELETE', '/api/signups/:sid')) { if (!store.removeSignup(m[1])) throw new InputError('That sign-up isn\'t here any more.'); return ok(); }
  return null;
}



return { appState, handle };
})();
window.BellringerEngine = { Store: mods.store.Store, InputError: mods.store.InputError, alertEmail: mods.store.alertEmail, maskEmail: mods.store.maskEmail, handle: mods.api.handle, appState: mods.api.appState, disk: disk };
})();
