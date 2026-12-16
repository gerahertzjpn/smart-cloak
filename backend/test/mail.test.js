// 引換券メール：設定がなければ送らない。設定があれば、メールサーバー（SMTP）に正しく送る。
// 本物のメールサーバーの代わりに、テストの中で小さな SMTP サーバーを動かして受け取った内容を調べる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createMailer } from '../src/mail.js';

// 受け取ったメールを mails に入れるだけの SMTP サーバー（ログインなし・暗号化なし）
function fakeSmtp() {
  const mails = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let data = null;
    const mail = { to: [] };
    socket.write('220 fake ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let i;
      while ((i = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data !== null) {
          if (line === '.') {
            mail.data = data.join('\n');
            mails.push(mail);
            data = null;
            socket.write('250 OK\r\n');
          } else data.push(line);
        } else if (/^(EHLO|HELO)/i.test(line)) socket.write('250 fake\r\n');
        else if (/^MAIL FROM/i.test(line)) { mail.from = line; socket.write('250 OK\r\n'); }
        else if (/^RCPT TO/i.test(line)) { mail.to.push(line); socket.write('250 OK\r\n'); }
        else if (/^DATA/i.test(line)) { data = []; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { socket.end('221 bye\r\n'); }
        else socket.write('250 OK\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, mails, port: server.address().port })));
}

test('SMTP_HOST がなければメールは送らない', async () => {
  const mailer = createMailer({});
  assert.equal(mailer.enabled, false);
  await assert.rejects(mailer.verify(), /設定されていません/);
});

test('設定があれば、送信者の表示名つきで引換券メールを送る', async () => {
  const { server, mails, port } = await fakeSmtp();
  try {
    const mailer = createMailer({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), MAIL_FROM: 'cloak@example.com' });
    assert.equal(mailer.enabled, true);
    assert.deepEqual(mailer.from, { name: 'LUGGAGE CLOAK クローク', address: 'cloak@example.com' });
    await mailer.verify();
    await mailer.sendTicket({
      to: 'guest@example.com', guestName: '山田 太郎', eventName: '山田家・佐藤家 披露宴', itemCount: 2,
      ticketUrl: 'https://cloak.example/t/abc',
    });
    assert.equal(mails.length, 1);
    assert.match(mails[0].from, /cloak@example\.com/);
    assert.match(mails[0].to[0], /guest@example\.com/);
    const body = Buffer.from(mails[0].data.split('\n\n').slice(1).join(''), 'base64').toString('utf8');
    assert.match(body, /山田 太郎 様/);
    assert.match(body, /お預かり品：2 点/);
    assert.match(body, /https:\/\/cloak\.example\/t\/abc/);

    await mailer.sendPrereg({
      to: 'guest@example.com', guestName: '小林 愛', eventName: '伊藤家・中村家 披露宴', dateText: '12月17日',
      passUrl: 'https://cloak.example/r/xyz',
    });
    assert.equal(mails.length, 2);
    const prereg = Buffer.from(mails[1].data.split('\n\n').slice(1).join(''), 'base64').toString('utf8');
    assert.match(prereg, /小林 愛 様/);
    assert.match(prereg, /ご利用日：12月17日/);
    assert.match(prereg, /https:\/\/cloak\.example\/r\/xyz/);
  } finally {
    server.close();
  }
});
