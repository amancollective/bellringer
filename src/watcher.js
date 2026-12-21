// The background work: checking product pages on a schedule, and sending alerts after a restock.
// Checks run one at a time with a pause between visits to the same store, so Bellringer is never
// more than a gentle visitor; alerts go out about one a second.
import { checkProduct, CheckError } from './stock.js';
import { alertEmail } from './store.js';

const sleepFor = (ms) => new Promise((r) => setTimeout(r, ms));

export function createWatcher(store, { fetch: doFetch = fetch, send, unsubscribeUrl, now = () => Date.now(), sleep = sleepFor, gapMs = 3000, sendGapMs = 1000, log = () => {} } = {}) {
  const robotsCache = new Map();
  let running = false;
  const lastVisit = new Map(); // origin -> time

  /** Products that are due a check: not paused, and not checked within the interval. */
  function due() {
    const every = Math.max(10, store.settings.interval) * 60e3;
    return store.products.filter((p) => !p.paused && (!p.lastCheck || now() - Date.parse(p.lastCheck) >= every))
      .sort((a, b) => (a.lastCheck ?? '').localeCompare(b.lastCheck ?? ''));
  }

  async function check(p) {
    const origin = new URL(p.url).origin;
    const wait = (lastVisit.get(origin) ?? 0) + gapMs - now();
    if (wait > 0) await sleep(wait);
    lastVisit.set(origin, now());
    let result;
    try { result = await checkProduct(p, { fetch: doFetch, robotsCache, now: now() }); } catch (e) {
      if (!(e instanceof CheckError)) throw e;
      result = { error: e.message };
    }
    // The product may have been deleted while its page loaded.
    if (!store.products.includes(p)) return null;
    store.recordCheck(p.id, result);
    return result;
  }

  async function sendAlerts() {
    if (!send) return 0;
    let n = 0;
    for (const s of store.dueAlerts(200)) {
      const p = store.products.find((x) => x.id === s.productId);
      if (!p || s.status !== 'waiting') continue;
      const mail = alertEmail(store.settings, p, unsubscribeUrl(s.id));
      try { await send({ to: s.email, ...mail, unsubscribe: unsubscribeUrl(s.id) }); store.markSent(s.id); n++; } catch (e) { store.markFailed(s.id, e.message); log(e); }
      if (sendGapMs) await sleep(sendGapMs);
    }
    return n;
  }

  /** One round: check what's due, then send what's due. Rounds never overlap. */
  async function tick() {
    if (running) return { busy: true };
    running = true;
    try {
      let checked = 0;
      for (const p of due()) { if (await check(p)) checked++; }
      const sent = await sendAlerts();
      return { checked, sent };
    } finally { running = false; }
  }

  let timer = null;
  return {
    tick, check, sendAlerts, due,
    start(everyMs = 60e3) { timer = setInterval(() => { tick().catch(log); }, everyMs); timer.unref?.(); setTimeout(() => tick().catch(log), 2000).unref?.(); },
    stop() { clearInterval(timer); },
  };
}
