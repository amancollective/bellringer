import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserEngine } from '../scripts/build-engine.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the browser copy of the code is up to date (run "npm run build" if this fails)', () => {
  assert.equal(fs.readFileSync(path.join(root, 'site/shared/engine.js'), 'utf8'), browserEngine());
});

test('the browser copy keeps products and sign-ups like the server', () => {
  const window = {};
  new Function('window', 'crypto', 'btoa', fs.readFileSync(path.join(root, 'site/shared/engine.js'), 'utf8'))(window, globalThis.crypto, globalThis.btoa);
  const E = window.BellringerEngine;
  const store = new E.Store('demo');
  const id = E.handle(store, 'POST', '/api/products', { name: 'Mug', url: 'https://shop.example/mug' }).data.id;
  store.recordCheck(id, { state: 'out', how: 'test' });
  store.addSignup(id, 'mia@example.com');
  E.handle(store, 'POST', `/api/products/${id}/restock`, {});
  assert.equal(store.dueAlerts().length, 1);
  assert.equal(E.appState(store).stats.waiting, 1);
  assert.equal(E.handle(store, 'GET', '/api/nothing', {}), null);
});

test('the dashboard and the sign-up form build pages without inserting HTML', () => {
  for (const f of ['site/app/app.js', 'site/widget.js']) assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(fs.readFileSync(path.join(root, f), 'utf8')), f);
});
