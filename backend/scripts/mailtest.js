// メール送信の確認（VM 上で実行する。make vm-mail の最後に自動で実行される）。
//   node scripts/mailtest.js 送信先のメールアドレス
// メールサーバーに接続・ログインできるか確認し、見本の引換券メールを1通送る。
import { createMailer } from '../src/mail.js';

const to = process.argv[2];
if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
  console.error('使い方：node scripts/mailtest.js 送信先のメールアドレス');
  process.exit(1);
}

const mailer = createMailer();
try {
  await mailer.verify();
  console.log(`メールサーバー OK：${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587} にログインできました`);
  await mailer.sendTicket({
    to,
    guestName: 'テスト',
    eventName: 'メール送信の確認',
    itemCount: 1,
    ticketUrl: `${process.env.PUBLIC_URL || 'https://example.com'}/t/00000000-0000-4000-8000-000000000000`,
  });
  console.log(`送信 OK：${to} に見本の引換券メールを送りました（迷惑メールのフォルダも確認してください）`);
} catch (err) {
  console.error(`メール送信の確認に失敗しました：${err.message}`);
  if (/Invalid login|Username and Password not accepted|EAUTH/i.test(String(err.message) + err.code)) {
    console.error('→ アドレスかアプリ パスワードが違います。Gmail の場合は「アプリ パスワード」（16文字）を使ってください。');
  }
  process.exit(1);
}
