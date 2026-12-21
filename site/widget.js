/* Bellringer's sign-up form, for your store's sold-out product pages.
   Put this where the Add to cart button would be, with your product's id from the dashboard:
     <div data-bellringer="PRODUCT_ID"></div>
     <script src="https://alerts.your-store.com/widget.js" async></script>
   Optional: data-color="#7A4B12" for the button, data-button="Notify me" for its words.
   The form only shows while Bellringer thinks the product is sold out. */
(function () {
  'use strict';
  var me = document.currentScript || [].slice.call(document.querySelectorAll('script[src*="widget.js"]')).pop();
  var base = me ? new URL(me.src, location.href).origin : '';
  var CSS = ':host{all:initial;display:block;font:inherit;color:inherit}' +
    '*{box-sizing:border-box}form{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0;font:15px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}' +
    'p{margin:0 0 6px;width:100%;font-size:14px;color:inherit}' +
    'input{flex:1 1 200px;min-width:0;font:inherit;padding:10px 12px;border:1px solid #c9bfae;border-radius:8px;background:#fff;color:#222}' +
    'button{font:inherit;font-weight:600;padding:10px 16px;border:0;border-radius:8px;background:var(--c,#7A4B12);color:#fff;cursor:pointer}' +
    'button:disabled{opacity:.6;cursor:default}.hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}' +
    '.msg{width:100%;font-size:14px;margin:4px 0 0}.bad{color:#B3401F}';
  function mount(host) {
    var id = host.getAttribute('data-bellringer');
    if (!/^[a-f0-9]{12}$/.test(id || '') || host.__bellringer) return;
    host.__bellringer = true;
    fetch(base + '/w/products/' + id).then(function (r) { return r.ok ? r.json() : null; }).then(function (p) {
      if (!p || p.inStock) return;
      var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
      var style = document.createElement('style'); style.textContent = CSS; root.appendChild(style);
      var form = document.createElement('form');
      if (host.getAttribute('data-color')) form.style.setProperty('--c', host.getAttribute('data-color'));
      var intro = document.createElement('p'); intro.textContent = host.getAttribute('data-text') || 'Sold out. Leave your email and we\'ll tell you when it\'s back.';
      var email = document.createElement('input'); email.type = 'email'; email.required = true; email.autocomplete = 'email'; email.placeholder = 'Your email'; email.setAttribute('aria-label', 'Your email');
      var hp = document.createElement('input'); hp.className = 'hp'; hp.name = 'website'; hp.tabIndex = -1; hp.autocomplete = 'off'; hp.setAttribute('aria-hidden', 'true');
      var btn = document.createElement('button'); btn.type = 'submit'; btn.textContent = host.getAttribute('data-button') || 'Tell me when it\'s back';
      var msg = document.createElement('p'); msg.className = 'msg'; msg.setAttribute('role', 'status');
      [intro, email, hp, btn, msg].forEach(function (n) { form.appendChild(n); });
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        btn.disabled = true; msg.className = 'msg'; msg.textContent = '';
        // Sent as plain text, so the browser doesn't need to ask permission first.
        fetch(base + '/w/signup', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ product: id, email: email.value, website: hp.value }) })
          .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
          .then(function (x) {
            msg.textContent = x.ok ? x.d.message : (x.d.error || 'That didn\'t work. Try again.');
            if (x.ok) { email.disabled = true; btn.hidden = true; } else { msg.className = 'msg bad'; btn.disabled = false; }
          })
          .catch(function () { msg.className = 'msg bad'; msg.textContent = 'That didn\'t work. Check your connection and try again.'; btn.disabled = false; });
      });
      root.appendChild(form);
    }).catch(function () { /* stay hidden */ });
  }
  function scan() { [].forEach.call(document.querySelectorAll('[data-bellringer]'), mount); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
  window.Bellringer = { scan: scan };
})();
