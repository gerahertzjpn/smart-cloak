// お客様用の事前登録QRのページ（/r/<トークン>）。パスコードなしで開ける。
// このQRは、お預かりのときにも、お引き取りのときにも使える（QRは1つ）。
import { esc, fmtTime } from './common.js';
import { saveQr } from './qrsave.js';

const token = location.pathname.split('/').pop();
const params = new URLSearchParams(location.search);
const isNew = params.has('new');
const mailSent = params.has('mail');
const box = document.getElementById('content');

const TYPES = { banquet: 'ご宴会・パーティー', hotel: 'ホテルにご宿泊', other: 'クロークのご利用' };
const md = (iso) => {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}月${d}日`;
};
const period = (p) => (p.valid_from === p.valid_until ? md(p.valid_from) : `${md(p.valid_from)}〜${md(p.valid_until)}`);

// 状態ごとの案内。qr：QRを表示するか
const MESSAGES = {
  upcoming: { qr: true, text: 'ご利用日まで、この画面かQRコードの画像を保存しておいてください。<br>クロークでご提示いただくと、すぐにお預かりできます。' },
  today: { qr: true, text: 'このQRコードを、クロークの受付でご提示ください。' },
  stored: { qr: true, text: '' }, // 下でお預かり点数を入れる
  returned: { qr: true, text: 'すべてのお荷物をお返ししました。<br>またお預けになる際も、このQRコードをご提示ください。' },
  expired: { qr: false, text: 'この事前登録は有効期限が過ぎています。<br>クロークスタッフにお声がけください。' },
  cancelled: { qr: false, text: 'この事前登録は取り消されました。<br>クロークスタッフにお声がけください。' },
};

try {
  const res = await fetch(`/api/public/preregistrations/${encodeURIComponent(token)}`);
  if (!res.ok) throw new Error('事前登録が見つかりません。クロークスタッフにお声がけください。');
  const p = await res.json();
  const msg = MESSAGES[p.state] ?? MESSAGES.today;
  const text = p.state === 'stored'
    ? `お荷物 ${p.stored_count} 点をお預かりしています。<br>お受け取りの際も、このQRコードをご提示ください。`
    : msg.text;
  const qrData = `${location.origin}/r/${p.prereg_token}`;

  box.className = '';
  box.innerHTML = `
    ${isNew && msg.qr ? `<div class="alert ok">登録が完了しました。${mailSent ? '<br>このページのリンクをメールでもお送りしました。' : ''}</div>` : ''}
    <p class="guest">${esc(p.guest_name)} 様</p>
    <p class="muted">${p.event_name ? `${esc(p.event_name)}<br>${esc(fmtTime(p.event_starts_at))}` : `${esc(TYPES[p.guest_type] ?? '')}・${esc(period(p))}`}</p>
    ${msg.qr ? `<div class="qr"><img src="/api/qr.svg?data=${encodeURIComponent(qrData)}" alt="事前登録のQRコード"></div>` : ''}
    <p class="${msg.qr ? '' : 'done-ng'}">${text}</p>
    ${msg.qr ? `
      <button type="button" class="btn btn-primary btn-big" id="save-btn">QRコードを保存</button>
      <p class="muted small">スクリーンショットでも保存できます。<br>このページをブックマークしておくと、いつでも開けます。</p>` : ''}`;

  document.getElementById('save-btn')?.addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      const result = await saveQr(qrData, { filename: 'cloak-qr.png', caption: `${p.guest_name} 様` });
      if (result === 'downloaded') button.textContent = '✓ 保存しました';
    } catch (err) {
      alert(err.message);
    } finally {
      button.disabled = false;
    }
  });
} catch (err) {
  box.textContent = err.message;
}
