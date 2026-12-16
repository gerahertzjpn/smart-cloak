// 引換券メールの送信。
// SMTP_HOST が設定されていない場合はメールを送らない（画面のQRを使う）。
// パスワードなどはリポジトリに書かず、.env（ローカル）か VM の /etc/smart-cloak/app.env（make vm-mail）で渡す。
// 例（Gmail）：SMTP_HOST=smtp.gmail.com、SMTP_PORT=465、SMTP_USER=Gmailのアドレス、SMTP_PASS=アプリ パスワード
import nodemailer from 'nodemailer';

export function createMailer(env = process.env) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM, MAIL_FROM_NAME = 'LUGGAGE CLOAK クローク' } = env;
  if (!SMTP_HOST) {
    return {
      enabled: false,
      async verify() { throw new Error('メール送信が設定されていません（SMTP_HOST がありません）'); },
      async sendTicket() { throw new Error('メール送信が設定されていません'); },
      async sendPrereg() { throw new Error('メール送信が設定されていません'); },
    };
  }
  const port = Number(SMTP_PORT || 587);
  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: port === 465,
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS } : undefined,
  });

  // 送信者の表示名つき（例：LUGGAGE CLOAK クローク <cloak@example.com>）
  const from = { name: MAIL_FROM_NAME, address: MAIL_FROM || SMTP_USER };

  return {
    enabled: true,
    from,
    // メールサーバーに接続・ログインできるか確認する（送信はしない）
    verify: () => transport.verify(),
    async sendTicket({ to, guestName, eventName, itemCount, ticketUrl }) {
      const lines = [
        `${guestName} 様`,
        '',
        'クロークにてお荷物をお預かりいたしました。',
        eventName ? `ご出席のお集まり：${eventName}` : null,
        `お預かり品：${itemCount} 点`,
        '',
        'お引き取りの際は、下記のページに表示される引換券（QRコード）をスタッフにお見せください。',
        ticketUrl,
        '',
        '※ このメールは送信専用です。',
      ].filter((l) => l !== null);
      await transport.sendMail({
        from,
        to,
        subject: '【クローク】お荷物の引換券',
        text: lines.join('\n'),
      });
    },

    // 事前登録の確認メール（QRコードのページのリンク）
    async sendPrereg({ to, guestName, eventName, dateText, passUrl }) {
      const lines = [
        `${guestName} 様`,
        '',
        'クロークの事前登録を承りました。',
        eventName ? `ご出席のお集まり：${eventName}` : null,
        dateText ? `ご利用日：${dateText}` : null,
        '',
        '当日は、下記のページに表示されるQRコードをクロークの受付でご提示ください。',
        'お荷物をすぐにお預かりできます。お受け取りの際も、同じQRコードをお使いいただけます。',
        passUrl,
        '',
        '※ このメールは送信専用です。お心当たりのない場合は、このメールを破棄してください。',
      ].filter((l) => l !== null);
      await transport.sendMail({
        from,
        to,
        subject: '【クローク】事前登録のQRコード',
        text: lines.join('\n'),
      });
    },
  };
}
