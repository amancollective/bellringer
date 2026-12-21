import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { sendMail, buildMessage } from '../src/mail.js';
import { alertEmail, DEFAULT_SETTINGS } from '../src/store.js';

async function fakeSmtp() {
  const got = { lines: [], data: '' };
  const server = net.createServer((s) => {
    let inData = false, buf = '';
    s.write('220 fake ESMTP\r\n');
    s.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) !== -1) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) { if (line === '.') { inData = false; s.write('250 queued\r\n'); } else got.data += `${line}\n`; continue; }
        got.lines.push(line);
        if (/^EHLO/.test(line)) s.write('250-fake\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN/.test(line)) s.write('235 ok\r\n');
        else if (/^MAIL FROM|^RCPT TO/.test(line)) s.write('250 ok\r\n');
        else if (line === 'DATA') { inData = true; s.write('354 go\r\n'); }
        else if (line === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { got, port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

test('an alert goes through your mail server with an unsubscribe link and header', async () => {
  const smtp = await fakeSmtp();
  try {
    const mail = alertEmail({ ...DEFAULT_SETTINGS, storeName: 'Kiln & Co' }, { name: 'Stoneware mug', url: 'https://shop.example/mug' }, 'https://alerts.example/u/abc');
    await sendMail({ host: '127.0.0.1', port: smtp.port, user: 'u', pass: 'p', from: 'alerts@shop.example', fromName: 'Kiln & Co', secure: 'none' }, { to: 'mia@example.com', ...mail, unsubscribe: 'https://alerts.example/u/abc' });
    assert.ok(smtp.got.lines.includes('RCPT TO:<mia@example.com>'));
    assert.match(smtp.got.data, /^Subject: It's back: Stoneware mug$/m);
    assert.match(smtp.got.data, /^List-Unsubscribe: <https:\/\/alerts\.example\/u\/abc>$/m);
    assert.match(smtp.got.data, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m);
    const body = Buffer.from(smtp.got.data.split('\n\n')[1].replace(/\n/g, ''), 'base64').toString();
    assert.match(body, /unsubscribe here: https:\/\/alerts\.example\/u\/abc/);
  } finally { await smtp.close(); }
});

test('headers can\'t be broken by a product name', () => {
  const m = buildMessage({ from: 'a@b.co', to: 'c@d.co', subject: 'Mug\r\nBcc: x@y.z', text: 'hi' });
  assert.ok(!/^Bcc:/m.test(m));
});
