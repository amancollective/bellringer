/* The dashboard's JSON API, apart from sign-in and the work that visits pages or sends email.
   The server uses it, and so does the demo on GitHub Pages, which runs this same code in the
   browser with a pretend disk. */
import { InputError } from './store.js';

const ID = '([a-f0-9]{12})';
const R = (s) => new RegExp(`^${s.replace(/:id/g, ID).replace(/:sid/g, '([a-f0-9]{24})')}$`);

export function appState(store, extra = {}) {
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
export function handle(store, method, route, body) {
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

export { InputError };
