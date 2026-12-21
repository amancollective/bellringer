/* Bellringer's dashboard: today's numbers, products and their stock, sign-ups and settings.
   On GitHub Pages (or with #demo) it runs a demo: the same code as the server, on a pretend disk
   in this browser tab, with a made-up homeware store. It visits no pages and sends no email. */
(function () {
  'use strict';
  var E = window.BellringerEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('bellringer-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/today'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('bellringer-demo') === '1'; } catch (e) { return false; } })();
  var S = null;
  var route = { view: 'today', arg: null };
  var ui = { search: '', filter: 'all', adding: false };
  var $ = function (id) { return document.getElementById(id); };

  /* ------------------------------------------------------------ small helpers */
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 4200);
  }
  var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); };
  function when(iso) {
    if (!iso) return 'never';
    var mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return plural(mins, 'minute') + ' ago';
    if (mins < 1440) return plural(Math.round(mins / 60), 'hour') + ' ago';
    try { return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(iso)); } catch (e) { return iso.slice(0, 10); }
  }
  var product = function (id) { return S.products.filter(function (p) { return p.id === id; })[0] || null; };
  var STATE = { in: 'In stock', out: 'Sold out', unknown: 'Can\'t tell', blocked: 'Not checked', error: 'Check failed' };
  function stateBadge(p) {
    if (p.paused) return el('span', { class: 'state paused', text: 'Paused' });
    var k = p.error && p.state !== 'blocked' ? 'error' : p.state;
    return el('span', { class: 'state ' + k, text: k === 'error' ? STATE.error : STATE[p.state] });
  }
  function head(title, acts, crumb) {
    return el('div', {}, [crumb ? el('a', { class: 'crumb', href: crumb[1], text: '← ' + crumb[0] }) : null, el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])])]);
  }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function copy(text, done) {
    var ok = function () { toast(done || 'Copied.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, function () { prompt('Copy this:', text); });
    else prompt('Copy this:', text);
  }
  var base = function () { return DEMO ? 'https://alerts.your-store.com' : (S.setup.publicUrl || location.origin); };

  /* ------------------------------------------------------------ talking to the server, or the demo */
  async function api(method, path, body) {
    if (DEMO) return demo(method, path, body);
    var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Bellringer': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
    var data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (res.status === 401) { showLogin(data.passwordSet); throw new Error(data.error || 'Please sign in.'); }
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
    if (data.products) S = data;
    return data;
  }
  async function act(method, path, body, done) {
    try { var r = await api(method, path, body); if (done) toast(typeof done === 'function' ? done(r) : done); render(); return r; } catch (e) { toast(e.message); return null; }
  }

  /* ------------------------------------------------------------ the demo */
  var D = null;
  function demoState() { return JSON.parse(JSON.stringify(E.appState(D, { passwordSet: true, demo: true, publicUrl: 'https://alerts.your-store.com', mail: { ready: true, from: 'hello@your-store.com', smtp: true, publicUrl: true } }))); }
  async function demo(method, path, body) {
    var route = path.split('?')[0];
    var data = {};
    var m;
    try {
      if (route === '/api/state') { /* nothing to change */ }
      else if ((m = route.match(/^\/api\/products\/([a-f0-9]{12})\/check$/))) throw new Error('In the demo, Bellringer doesn\'t visit pages. On your server it checks each one every ' + D.settings.interval + ' minutes.');
      else if (route === '/api/test-email') throw new Error('In the demo, no email is sent.');
      else if (route === '/api/products' && method === 'POST') {
        data = E.handle(D, method, route, body).data;
        D.recordCheck(data.id, { state: 'out', how: 'the page\'s product data' });
        data.checked = { state: 'out', how: 'In the demo, new products start as sold out.' };
      } else {
        var r = E.handle(D, method, route, body);
        if (!r) throw new Error('Not found.');
        data = r.data;
        if ((m = route.match(/^\/api\/products\/([a-f0-9]{12})\/restock$/))) {
          // What the server's sender does, without sending anything.
          var due = D.dueAlerts(1000);
          due.forEach(function (s) { D.markSent(s.id); });
          data.demoSent = due.length;
        }
      }
    } catch (e) { throw new Error(e.message); }
    S = Object.assign(demoState(), data);
    return S;
  }
  function demoSeed() {
    D = new E.Store('demo');
    var now = Date.now();
    var ago = function (mins) { return new Date(now - mins * 60000).toISOString(); };
    D.now = function () { return Date.now(); };
    D.setSettings({ storeName: 'Kiln & Linen', storeUrl: 'https://kilnandlinen.example', fromName: 'Kiln & Linen', interval: 30, origins: 'https://kilnandlinen.example' });
    var items = [['Stoneware mug, ochre', 'stoneware-mug-ochre', 'out', 47], ['Linen apron, rust', 'linen-apron-rust', 'out', 31], ['Pour-over set', 'pour-over-set', 'out', 22], ['Serving board, oak', 'serving-board-oak', 'out', 14], ['Tea towel, stripe', 'tea-towel-stripe', 'in', 0], ['Bud vase, sage', 'bud-vase-sage', 'in', 0], ['Candle, fig and cedar', 'candle-fig-cedar', 'out', 6]];
    var names = ['mia', 'ravi', 'ana', 'jules', 'sam', 'noor', 'theo', 'lena', 'kai', 'ivy', 'omar', 'zoe', 'leo', 'ines', 'max', 'aya'];
    var domains = ['gmail.com', 'outlook.com', 'icloud.com', 'proton.me', 'yahoo.com'];
    var k = 0;
    items.forEach(function (it, i) {
      var p = D.addProduct({ name: it[0], url: 'https://kilnandlinen.example/products/' + it[1], soldOutText: i === 3 ? 'Sold out' : '' });
      p.createdAt = ago(60 * 24 * 40);
      D.recordCheck(p.id, { state: 'out', how: i === 3 ? 'the words "Sold out" are on the page' : 'the page\'s product data' });
      for (var j = 0; j < it[3]; j++) {
        var r = D.addSignup(p.id, names[k % names.length] + (k > 15 ? k : '') + '@' + domains[k % domains.length]);
        r.signup.createdAt = ago(60 * (2 + (k * 37) % (24 * 20)));
        k++;
      }
      p.lastCheck = ago(4 + i * 3);
    });
    // Two products came back this month, and their shoppers were told.
    [4, 5].forEach(function (i, n) {
      var p = D.products[i];
      for (var j = 0; j < [18, 9][n]; j++) D.addSignup(p.id, names[(k + j) % names.length] + 'x' + j + '@' + domains[j % domains.length]);
      D.restock(p.id, 'the page shows it in stock');
      D.dueAlerts(1000).forEach(function (s) { D.markSent(s.id); });
      p.restockedAt = ago(60 * 24 * (3 + n * 5));
    });
    D.signups.forEach(function (s) { if (s.sentAt) s.sentAt = ago(60 * 24 * 3); });
    D.products[6].state = 'unknown'; D.products[6].how = 'the page doesn\'t say. Add the words your store shows when it\'s sold out, such as "Sold out".';
    D.log.forEach(function (l, i) { l.at = ago(30 + i * 190); });
    D.save();
  }

  /* ------------------------------------------------------------ sign-in */
  function showLogin(passwordSet) {
    $('shell').hidden = true;
    $('login').hidden = false;
    $('login-error').textContent = passwordSet === false ? 'Bellringer only opens from the computer it runs on until you set BELLRINGER_PASSWORD.' : '';
    $('login-password').focus();
  }
  $('login-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    try {
      var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Bellringer': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
      var d = await res.json();
      if (!res.ok) { $('login-error').textContent = d.error; return; }
      $('login-password').value = '';
      await boot();
    } catch (e) { $('login-error').textContent = 'Bellringer can\'t be reached. Is it running?'; }
  });

  /* ------------------------------------------------------------ views */
  function viewToday() {
    var st = S.stats;
    var out = [head(S.settings.storeName ? 'Today at ' + S.settings.storeName : 'Today')];
    var todo = [];
    if (!S.setup.mail.smtp) todo.push(el('li', {}, ['Set ', el('code', { text: 'SMTP_HOST' }), ' and ', el('code', { text: 'MAIL_FROM' }), ' on the server, so alerts can be sent.']));
    if (!S.setup.mail.publicUrl && !DEMO) todo.push(el('li', {}, ['Set ', el('code', { text: 'BELLRINGER_PUBLIC_URL' }), ' to this server\'s address, for the sign-up form and unsubscribe links.']));
    if (!S.settings.storeName) todo.push(el('li', {}, [el('a', { href: '#/settings', text: 'Add your store\'s name' }), ', which goes in the alert emails.']));
    if (!S.products.length) todo.push(el('li', {}, [el('a', { href: '#/products', text: 'Add your first product' }), ', then put its sign-up form on the product page.']));
    if (todo.length) out.push(el('div', { class: 'card' }, [el('h2', { text: 'To finish setting up' }), el('ol', { class: 'steps' }, todo)]));
    out.push(el('div', { class: 'grid' }, [
      el('div', { class: 'card stat' }, [el('div', { class: 'mute', text: 'Shoppers waiting' }), el('div', { class: 'big', text: String(st.waiting) }), el('div', { class: 'hint', text: plural(st.productsWaiting, 'product') + ' with a list' })]),
      el('div', { class: 'card stat' }, [el('div', { class: 'mute', text: 'Sign-ups this month' }), el('div', { class: 'big', text: String(st.signupsThisMonth) }), el('div', { class: 'hint', text: 'Each one is a shopper who wanted something' })]),
      el('div', { class: 'card stat good' }, [el('div', { class: 'mute', text: 'Alerts sent this month' }), el('div', { class: 'big', text: String(st.sentThisMonth) }), el('div', { class: 'hint', text: 'One email per shopper, when it came back' })]),
    ]));
    var max = S.demand.length ? S.demand[0].waiting : 1;
    out.push(el('div', { class: 'two' }, [
      el('div', { class: 'card' }, [el('h2', { text: 'What shoppers want most' }), el('p', { class: 'mute', text: 'Sold-out products, by how many shoppers are waiting. Reorder from the top.' })].concat(S.demand.length ? S.demand.slice(0, 8).map(function (d, i) {
        var bar = el('span'); bar.style.width = (d.waiting / max * 100) + '%';
        return el('div', { class: 'rank' }, [el('span', { class: 'n', text: String(i + 1) }), el('a', { class: 'desc', href: '#/products/' + d.id, text: d.name }), el('span', { class: 'num', text: d.waiting + ' waiting' }), el('div', { class: 'barw' }, [bar])]);
      }) : [el('p', { class: 'mute', text: 'Nobody is waiting yet. Sign-ups show up here as they come in.' })])),
      el('div', { class: 'card' }, [el('h2', { text: 'What happened' }), S.log.length ? el('ul', { class: 'log' }, S.log.slice(0, 10).map(function (l) { return el('li', {}, [l.text, ' ', el('span', { class: 'mute', text: when(l.at) })]); })) : el('p', { class: 'mute', text: 'Nothing yet.' })]),
    ]));
    return out;
  }

  function viewProducts() {
    if (route.arg) return viewProduct(product(route.arg));
    var out = [head('Products', [el('button', { class: 'btn primary', type: 'button', text: 'Add a product', onclick: function () { ui.adding = !ui.adding; render(); } })])];
    if (ui.adding || !S.products.length) {
      var name = el('input', { type: 'text', placeholder: 'Stoneware mug, ochre' });
      var url = el('input', { type: 'url', placeholder: 'https://your-store.com/products/stoneware-mug' });
      var sold = el('input', { type: 'text', placeholder: 'Sold out' });
      out.push(el('div', { class: 'card form' }, [el('h2', { text: 'Add a product' }),
        el('div', { class: 'row' }, [field('Name', name, 'As shoppers know it'), field('Product page', url)]),
        field('Words your store shows when it\'s sold out (optional)', sold, 'Most stores say so in their product data, and Bellringer reads that. If yours doesn\'t, type the words on the page, such as "Sold out".'),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Add and check it', onclick: async function () {
          this.disabled = true; this.textContent = 'Checking the page…';
          var r = await act('POST', '/api/products', { name: name.value, url: url.value, soldOutText: sold.value }, function (r) { var p = product(r.id); return p.error ? 'Added, but the check failed: ' + p.error : 'Added. It\'s ' + STATE[p.state].toLowerCase() + (p.state === 'unknown' ? '' : ', going by ' + p.how) + '.'; });
          if (r) { ui.adding = false; location.hash = '#/products/' + r.id; } else { this.disabled = false; this.textContent = 'Add and check it'; }
        } }), S.products.length ? el('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: function () { ui.adding = false; render(); } }) : null])]));
    }
    if (!S.products.length) return out;
    out.push(el('div', { class: 'card scroll' }, [el('table', {}, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Product' }), el('th', { text: 'Stock' }), el('th', { class: 'r', text: 'Waiting' }), el('th', { text: 'Checked' })])]),
      el('tbody', {}, S.products.slice().sort(function (a, b) { return b.waiting - a.waiting || a.name.localeCompare(b.name); }).map(function (p) {
        return el('tr', {}, [el('td', {}, [el('a', { class: 'desc', href: '#/products/' + p.id, text: p.name }), el('span', { class: 'sub', text: p.url.replace(/^https?:\/\//, '') })]), el('td', {}, [stateBadge(p)]), el('td', { class: 'r num', text: String(p.waiting) }), el('td', { class: 'mute', text: p.paused ? 'paused' : when(p.lastCheck) })]);
      })),
    ])]));
    return out;
  }

  function viewProduct(p) {
    if (!p) return [head('Not found', [], ['Products', '#/products']), el('p', { text: 'That product isn\'t here any more.' })];
    var out = [head(p.name, [stateBadge(p)], ['Products', '#/products'])];
    var status = p.paused ? 'Paused: Bellringer isn\'t checking this page.' : p.error ? 'The last check failed: ' + p.error : p.state === 'blocked' ? 'Bellringer doesn\'t visit this page because ' + p.how : p.state === 'unknown' ? 'Bellringer can\'t tell yet: ' + p.how : STATE[p.state] + ', going by ' + p.how + '.';
    out.push(el('div', { class: 'card form' }, [el('p', {}, [el('a', { href: p.url, target: '_blank', rel: 'noopener', text: p.url })]), el('p', { text: status }), el('p', { class: 'mute', text: 'Checked ' + when(p.lastCheck) + '. ' + (p.restockedAt ? 'Last back in stock ' + when(p.restockedAt) + '.' : '') }),
      el('div', { class: 'acts' }, [
        el('button', { class: 'btn', type: 'button', text: 'Check now', onclick: function () { act('POST', '/api/products/' + p.id + '/check', {}, function (r) { var x = product(p.id); return x.error ? 'The check failed: ' + x.error : 'Checked: ' + STATE[x.state].toLowerCase() + '.'; }); } }),
        p.waiting ? el('button', { class: 'btn primary', type: 'button', text: 'Mark back in stock and send ' + plural(p.waiting, 'alert'), onclick: function () { if (confirm('Email the ' + plural(p.waiting, 'shopper') + ' waiting for ' + p.name + ' now?')) act('POST', '/api/products/' + p.id + '/restock', {}, function (r) { return DEMO ? 'Marked back in stock. On your server, ' + plural(r.demoSent || 0, 'email') + ' would have gone out.' : 'Marked back in stock. The alerts are going out now.'; }); } }) : null,
        p.state !== 'out' ? el('button', { class: 'btn', type: 'button', text: 'Mark sold out', onclick: function () { act('POST', '/api/products/' + p.id + '/soldout', {}, 'Marked sold out. Shoppers can sign up.'); } }) : null,
        el('button', { class: 'btn', type: 'button', text: p.paused ? 'Resume checks' : 'Pause checks', onclick: function () { act('PUT', '/api/products/' + p.id, { paused: !p.paused }, p.paused ? 'Checks resumed.' : 'Paused.'); } }),
      ])]));
    var snippet = '<div data-bellringer="' + p.id + '"></div>\n<script src="' + base() + '/widget.js" async></script>';
    var color = '#7A4B12';
    out.push(el('div', { class: 'card form' }, [el('h2', { text: 'The sign-up form' }),
      el('p', { text: 'Put this in your product page template where the Add to cart button goes. It only shows while the product is sold out.' }),
      el('pre', { class: 'code', text: snippet }),
      el('div', { class: 'acts' }, [el('button', { class: 'btn small', type: 'button', text: 'Copy the code', onclick: function () { copy(snippet, 'Code copied.'); } }), el('button', { class: 'btn small', type: 'button', text: 'Copy the sign-up page link', onclick: function () { copy(base() + '/w/p/' + p.id, 'Link copied. Use it for a Notify me button if your store can\'t add code.'); } })]),
      el('p', { class: 'mute', text: 'What shoppers see:' }),
      (function () {
        var b = el('button', { class: 'btn', type: 'button', text: 'Tell me when it\'s back', onclick: function () { toast('This is a preview. On your store, the shopper is added to the list.'); } });
        b.style.background = color; b.style.color = '#fff'; b.style.borderColor = color;
        return el('div', { class: 'preview' }, [el('p', { text: 'Sold out. Leave your email and we\'ll tell you when it\'s back.' }), el('div', { class: 'pf' }, [el('input', { type: 'email', placeholder: 'Your email', 'aria-label': 'Preview email' }), b])]);
      })()]));
    var name = el('input', { type: 'text', value: p.name });
    var url = el('input', { type: 'url', value: p.url });
    var sold = el('input', { type: 'text', value: p.soldOutText, placeholder: 'Sold out' });
    out.push(el('div', { class: 'card form' }, [el('h2', { text: 'Details' }), el('div', { class: 'row' }, [field('Name', name), field('Product page', url)]), field('Words your store shows when it\'s sold out', sold, 'Leave empty to use the page\'s product data'),
      el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { act('PUT', '/api/products/' + p.id, { name: name.value, url: url.value, soldOutText: sold.value }, 'Saved.'); } }),
        el('button', { class: 'btn danger', type: 'button', text: 'Delete product', onclick: function () { if (confirm('Delete ' + p.name + '?' + (p.waiting ? ' The ' + plural(p.waiting, 'shopper') + ' waiting won\'t be told.' : ''))) act('DELETE', '/api/products/' + p.id, undefined, 'Deleted.').then(function (r) { if (r) location.hash = '#/products'; }); } })])]));
    var list = S.signups.filter(function (s) { return s.productId === p.id && s.status === 'waiting'; });
    out.push(el('div', { class: 'card' }, [el('h2', { text: list.length ? plural(list.length, 'shopper') + ' waiting' : 'Nobody waiting' }), list.length ? signupTable(list, false) : el('p', { class: 'mute', text: 'Sign-ups for this product show up here.' })]));
    return out;
  }

  function signupTable(list, showProduct) {
    return el('table', {}, [el('tbody', {}, list.slice(0, 300).map(function (s) {
      var p = product(s.productId);
      return el('tr', {}, [el('td', { class: 'desc', text: s.email }), showProduct ? el('td', {}, [p ? el('a', { href: '#/products/' + p.id, text: p.name }) : '']) : null, el('td', { class: 'mute', text: s.status === 'sent' ? 'Told ' + when(s.sentAt) : s.status === 'failed' ? 'Couldn\'t be sent: ' + s.error : 'Signed up ' + when(s.createdAt) }),
        el('td', { class: 'r' }, [s.status === 'waiting' ? el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { if (confirm('Remove ' + s.email + ' from the list?')) act('DELETE', '/api/signups/' + s.id, undefined, 'Removed, and the address deleted.'); } }) : null])]);
    }))]);
  }

  function viewSignups() {
    var search = el('input', { type: 'search', class: 'search', placeholder: 'Search emails', value: ui.search, 'aria-label': 'Search', oninput: function () { ui.search = this.value; clearTimeout(search.t); search.t = setTimeout(function () { render(); var s = document.querySelector('input[type=search]'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 250); } });
    var show = el('select', { 'aria-label': 'Show', onchange: function () { ui.filter = this.value; render(); } }, [['all', 'Everyone'], ['waiting', 'Waiting'], ['sent', 'Told'], ['failed', 'Couldn\'t be sent']].map(function (o) { return el('option', { value: o[0], text: o[1], selected: ui.filter === o[0] }); }));
    var list = S.signups.filter(function (s) { return (ui.filter === 'all' || s.status === ui.filter) && (!ui.search || s.email.indexOf(ui.search.toLowerCase()) >= 0); });
    return [head('Sign-ups', [search, show]), el('p', { class: 'mute', text: 'Each shopper gets one email, when the product is back. After that, Bellringer deletes their address and keeps only a masked one for your counts. Shoppers can unsubscribe from the email at any time.' }),
      el('div', { class: 'card scroll' }, [list.length ? signupTable(list, true) : el('p', { class: 'mute', text: 'Nobody here yet.' })])];
  }

  function viewSettings() {
    var s = S.settings, mail = S.setup.mail;
    var store = el('input', { type: 'text', value: s.storeName, placeholder: 'Kiln & Linen' });
    var storeUrl = el('input', { type: 'url', value: s.storeUrl, placeholder: 'https://your-store.com' });
    var fromName = el('input', { type: 'text', value: s.fromName, placeholder: s.storeName || 'Your store' });
    var interval = el('select', {}, [10, 15, 30, 60, 120, 360, 1440].map(function (n) { return el('option', { value: String(n), text: n < 60 ? 'Every ' + n + ' minutes' : n === 60 ? 'Every hour' : n === 1440 ? 'Once a day' : 'Every ' + n / 60 + ' hours', selected: n === s.interval }); }));
    var origins = el('textarea', { rows: 2, placeholder: 'https://your-store.com' }); origins.value = s.origins.join('\n');
    var subject = el('input', { type: 'text', value: s.subject });
    var message = el('textarea', { rows: 4 }); message.value = s.message;
    var testTo = el('input', { type: 'email', placeholder: 'you@your-store.com', 'aria-label': 'Send a test to' });
    var hook = base() + '/hook/' + s.hookSecret;
    return [head('Settings'),
      el('div', { class: 'card form' }, [el('h2', { text: 'Your store' }), el('div', { class: 'row' }, [field('Store name', store), field('Store address', storeUrl)]),
        el('div', { class: 'row' }, [field('Emails come from', fromName, 'The name shoppers see'), field('Check product pages', interval, 'Gentler is fine: most restocks don\'t need a faster alert')]),
        field('Store addresses that can use the sign-up form', origins, 'One per line, such as https://your-store.com and https://www.your-store.com. Until you add one, any site can.'),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { act('PUT', '/api/settings', { storeName: store.value, storeUrl: storeUrl.value, fromName: fromName.value, interval: Number(interval.value), origins: origins.value }, 'Saved.'); } })])]),
      el('div', { class: 'card form' }, [el('h2', { text: 'The alert email' }), field('Subject', subject, '{product} and {store} are filled in for you'), field('Message', message, 'The product\'s link and an unsubscribe link are added under it'),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { act('PUT', '/api/settings', { subject: subject.value, message: message.value }, 'Saved.'); } })]),
        el('p', { class: 'mute', text: mail.ready ? 'Alerts are sent through your mail server' + (mail.from ? ' from ' + mail.from : '') + '.' : 'Alerts aren\'t being sent yet. Set SMTP_HOST, MAIL_FROM and BELLRINGER_PUBLIC_URL on the server.' }),
        el('div', { class: 'row' }, [field('Send a test to', testTo), el('button', { class: 'btn', type: 'button', text: 'Send test', onclick: function () { act('POST', '/api/test-email', { to: testTo.value }, 'Sent. Check your inbox.'); } })])]),
      el('div', { class: 'card form' }, [el('h2', { text: 'Restock hook' }), el('p', { text: 'If your store can call a web address when stock changes (Shopify Flow, Zapier or your own code), have it send a POST here with the product\'s id or page address. Bellringer marks it back in stock and sends the alerts straight away, without waiting for the next check.' }),
        el('pre', { class: 'code', text: 'curl -X POST ' + hook + ' \\\n  -H "Content-Type: application/json" \\\n  -d \'{"product": "https://your-store.com/products/stoneware-mug"}\'' }),
        el('p', { class: 'mute', text: 'Send "inStock": false to mark it sold out. Keep this address private: anyone who has it can send your alerts.' }),
        el('div', { class: 'acts' }, [el('button', { class: 'btn small', type: 'button', text: 'Copy the address', onclick: function () { copy(hook, 'Copied.'); } }), el('button', { class: 'btn small danger', type: 'button', text: 'Make a new address', onclick: function () { if (confirm('The old address stops working. Make a new one?')) act('PUT', '/api/settings', { newHook: true }, 'New address made.'); } })])]),
      DEMO ? null : el('div', { class: 'card' }, [el('h2', { text: 'Sign out' }), el('button', { class: 'btn', type: 'button', text: 'Sign out', onclick: async function () { await fetch('/api/logout', { method: 'POST', headers: { 'X-Bellringer': '1' } }); location.reload(); } })]),
    ];
  }

  /* ------------------------------------------------------------ routing */
  var VIEWS = { today: viewToday, products: viewProducts, signups: viewSignups, settings: viewSettings };
  function readRoute() {
    var parts = location.hash.replace(/^#\/?/, '').split('/');
    route = { view: VIEWS[parts[0]] ? parts[0] : 'today', arg: parts[1] || null };
  }
  function render() {
    if (!S) return;
    var main = $('main');
    var y = window.scrollY;
    main.replaceChildren.apply(main, VIEWS[route.view]().filter(Boolean));
    document.querySelectorAll('[data-nav]').forEach(function (a) { if (a.dataset.nav === route.view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    $('w-count').hidden = !S.stats.waiting;
    $('w-count').textContent = S.stats.waiting;
    $('biz-name').textContent = S.settings.storeName || '';
    window.scrollTo(0, y);
  }
  window.addEventListener('hashchange', function () { readRoute(); render(); window.scrollTo(0, 0); $('main').focus({ preventScroll: true }); });

  async function boot() {
    if (DEMO) { $('demo-bar').hidden = false; demoSeed(); S = demoState(); }
    else await api('GET', '/api/state');
    $('login').hidden = true;
    $('shell').hidden = false;
    readRoute();
    render();
  }
  boot().catch(function (e) { if (!$('login').hidden) return; document.body.appendChild(el('p', { class: 'error pad', text: e.message })); });
})();
