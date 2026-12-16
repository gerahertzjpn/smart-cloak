// お客様向けの事前登録フォーム（/pre、宴会ごとのリンクは /pre?e=<宴会のトークン>）。パスコードなしで開ける。
// 登録すると、事前登録QRのページ（/r/<トークン>）へ移る。
import { api, esc, fmtTime } from './common.js';

const $ = (id) => document.getElementById(id);
const eventToken = new URLSearchParams(location.search).get('e');

// 日本時間の今日から n 日後を 'YYYY-MM-DD' で
const jstDay = (n) => new Date(Date.now() + 9 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const dayLabel = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  const base = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WEEK[d.getUTCDay()]}）`;
  return n === 0 ? `${base} 今日` : n === 1 ? `${base} 明日` : base;
};

function message(text, kind = 'info') {
  $('page-msg').hidden = false;
  $('page-msg').className = `alert ${kind}`;
  $('page-msg').textContent = text;
}

async function init() {
  if (eventToken) {
    // 宴会ごとのリンク：種類と日付は決まっているので出さない
    $('type-field').hidden = true;
    $('date-field').hidden = true;
    let event;
    try {
      event = await api(`/public/events/${encodeURIComponent(eventToken)}`);
    } catch (err) {
      return message(err.status === 404 ? 'このリンクは使用できません。クロークスタッフにお声がけください。' : err.message, 'ng');
    }
    $('event-box').hidden = false;
    $('event-box').innerHTML = `<div class="event-name">${esc(event.name)}</div>
      <div class="muted">${esc(fmtTime(event.starts_at))}${event.venue ? `　${esc(event.venue)}` : ''}</div>`;
    if (event.closed) return message('この宴会の事前登録は終了しました。');
    if (!event.open) return message(`事前登録は ${fmtTime(event.opens_at)} から受け付けます。`);
  } else {
    $('booking-box').hidden = false; // 予約番号での呼び出し（宴会のリンクでは出さない）
    $('visit-date').innerHTML = [0, 1, 2, 3]
      .map((n) => `<option value="${jstDay(n)}">${dayLabel(jstDay(n), n)}</option>`)
      .join('');
  }
  $('pre-form').hidden = false;
}

$('pre-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('form-error').hidden = true;
  const fail = (text, focusId) => {
    $('form-error').hidden = false;
    $('form-error').textContent = text;
    if (focusId) $(focusId).focus();
  };
  if (!$('guest-name').value.trim()) return fail('お名前を入力してください。', 'guest-name');
  if (!$('guest-phone').value.trim()) return fail('電話番号を入力してください。', 'guest-phone');
  if (!$('consent').checked) return fail('個人情報の取り扱いに同意してください。', 'consent');

  const button = $('submit-btn');
  button.disabled = true;
  button.textContent = '登録しています…';
  try {
    const body = {
      guest_name: $('guest-name').value,
      guest_phone: $('guest-phone').value,
      guest_email: $('guest-email').value,
      note: $('guest-note').value,
      consent: true,
      website: $('website').value,
    };
    if (eventToken) body.event_token = eventToken;
    else {
      body.guest_type = document.querySelector('input[name="guest_type"]:checked').value;
      body.visit_date = $('visit-date').value;
    }
    const { prereg_token, mail } = await api('/public/preregistrations', { method: 'POST', body });
    location.href = `/r/${prereg_token}?new=1${mail?.sent ? '&mail=1' : ''}`;
  } catch (err) {
    fail(err.message);
    button.disabled = false;
    button.textContent = '登録してQRコードを受け取る';
  }
});

// ホテルの予約番号＋電話番号の下4桁で、取り込み済みの予約を呼び出す
$('booking-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('booking-error').hidden = true;
  const button = $('booking-btn');
  button.disabled = true;
  try {
    const { prereg_token } = await api('/public/preregistrations/lookup', {
      method: 'POST',
      body: { booking_ref: $('booking-ref').value, phone_last4: $('phone-last4').value },
    });
    location.href = `/r/${prereg_token}`;
  } catch (err) {
    $('booking-error').hidden = false;
    $('booking-error').textContent = err.message;
    button.disabled = false;
  }
});

init();
