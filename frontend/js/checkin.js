// お預かり画面：お客様情報 → 荷物を撮影して追加 → 確定（棚の自動割り当て）→ 引換券・タグ印刷
import { api, initPage, state, requireStaff, esc, iconFor, toast, showError, qrUrl, photoHtml, beep, tagCode } from './common.js';
import { openScanner } from './scanner.js';

const meta = await initPage({ needsStaff: true });
const $ = (id) => document.getElementById(id);

/** @type {{ typeId:number, typeName:string, note:string, photo:Blob|null, preview:string|null }[]} */
let items = [];
let lastDeposit = null;

// スマホ・タブレット（指で操作する端末）では入力欄に自動でフォーカスしない（キーボードが出てしまうため）
const isTouch = window.matchMedia('(pointer: coarse)').matches;
const focusInput = (id) => { if (!isTouch) $(id).focus(); };

// ---------- 事前登録QR ----------
/** 読み取った事前登録（なければ null） */
let prereg = null;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const TYPES = { banquet: '宴会', hotel: 'ホテル宿泊', other: 'その他' };
const md = (iso) => `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;

async function loadPrereg(tokenText) {
  try {
    const p = await api(`/preregistrations/${encodeURIComponent(tokenText)}`);
    prereg = p;
    $('guest-name').value = p.guest_name;
    $('guest-phone').value = p.guest_phone ?? '';
    $('guest-email').value = p.guest_email ?? '';
    $('deposit-note').value = p.note ?? '';
    const warnings = [];
    if (p.status === 'cancelled') warnings.push('この事前登録は取り消されています');
    else if (p.expired) warnings.push(`有効期限（${md(p.valid_until)}）を過ぎています`);
    if (p.active_deposits > 0) warnings.push(`このお客様は現在 ${p.active_deposits} 件お預かり中です`);
    const what = [TYPES[p.guest_type], p.event_name, p.booking_ref && `予約番号 ${p.booking_ref}`].filter(Boolean).join('・');
    $('prereg-info').className = `alert ${warnings.length ? 'warn' : 'ok'}`;
    $('prereg-info').innerHTML = `<strong>✓ 事前登録済み</strong>：${esc(what)}
      ${warnings.map((w) => `<div>⚠ ${esc(w)}</div>`).join('')}
      <div class="mt"><button type="button" class="btn btn-small" id="prereg-clear">事前登録を解除</button></div>`;
    $('prereg-info').hidden = false;
    beep(true);
    updateSteps();
    // 次は荷物の撮影：種類ボタンを押すだけ
    document.querySelector('.type-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (err) {
    beep(false);
    showError(err);
  }
}

function clearPrereg() {
  prereg = null;
  $('prereg-info').hidden = true;
  $('prereg-info').innerHTML = '';
}

$('prereg-input').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const value = e.target.value.trim();
  e.target.value = '';
  if (value) loadPrereg(value);
});
// スキャナーで名前の欄に読み取ってしまったときも、事前登録として扱う
$('guest-name').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !UUID_RE.test(e.target.value)) return;
  e.preventDefault();
  const value = e.target.value.trim();
  e.target.value = '';
  loadPrereg(value);
});
$('prereg-cam').addEventListener('click', async () => {
  const code = await openScanner({
    title: '事前登録のQRを読み取る',
    hint: 'お客様のスマートフォンに表示された QR を枠の中に写してください',
  });
  if (code) loadPrereg(code);
});
$('prereg-info').addEventListener('click', (e) => {
  if (e.target.id !== 'prereg-clear') return;
  clearPrereg();
  $('checkin-form').reset();
  updateSteps();
  focusInput('prereg-input');
});

// ---------- ステップ表示 ----------
function updateSteps() {
  const resultShown = !$('result').hidden;
  const hasName = $('guest-name').value.trim() !== '';
  const current = resultShown ? 4 : !hasName ? 1 : items.length === 0 ? 2 : 3;
  for (const li of $('steps').children) {
    const n = Number(li.dataset.step);
    li.className = n < current ? 'done' : n === current ? 'current' : '';
  }
}
$('guest-name').addEventListener('input', updateSteps);

// ---------- カメラ ----------
const video = $('video');
async function startCamera() {
  $('camera-retry').hidden = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 960 } } });
    video.srcObject = stream;
    video.hidden = false;
    $('camera-msg').hidden = true;
  } catch (err) {
    console.warn(err);
    video.hidden = true;
    $('camera-msg').hidden = false;
    $('camera-msg').textContent = 'カメラを使えません（写真なしでも登録できます）。ブラウザのカメラ許可を確認してください。';
    $('camera-retry').hidden = false;
  }
}
$('camera-retry').addEventListener('click', startCamera);
startCamera();

// 今のカメラ映像を JPEG にする。カメラがなければ null。
function capture() {
  if (video.hidden || !video.videoWidth) return Promise.resolve(null);
  const scale = Math.min(1, 1280 / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  $('flash').classList.add('on');
  setTimeout(() => $('flash').classList.remove('on'), 60);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

// ---------- 荷物の種類ボタン ----------
$('type-cards').innerHTML = meta.itemTypes
  .map(
    (t) => `<button type="button" class="type-card" data-id="${t.item_type_id}" data-name="${esc(t.name)}">
      <div class="icon">${iconFor(t.name)}</div>
      <div class="label">${esc(t.name)}</div>
      <div class="size">棚サイズ ${esc(t.size_class)}</div>
    </button>`,
  )
  .join('');

$('type-cards').addEventListener('click', async (e) => {
  const card = e.target.closest('.type-card');
  if (!card) return;
  const photo = await capture();
  items.push({
    typeId: Number(card.dataset.id),
    typeName: card.dataset.name,
    note: '',
    photo,
    preview: photo ? URL.createObjectURL(photo) : null,
  });
  renderItems();
});

function renderItems() {
  $('item-total').textContent = items.length;
  $('item-rows').innerHTML = items.length
    ? items
        .map(
          (it, i) => `<div class="item-row" data-index="${i}">
            <div class="thumb">${it.preview ? `<img src="${it.preview}" alt="">` : '写真なし'}</div>
            <div class="meta">
              <div>${iconFor(it.typeName)} ${esc(it.typeName)} <span class="muted">（${i + 1}点目）</span></div>
              <input type="text" class="item-note" placeholder="メモ（割れ物 など）" value="${esc(it.note)}" maxlength="200">
            </div>
            <div class="row-actions actions">
              <button type="button" class="btn btn-small" data-action="retake">📷 撮り直す</button>
              <button type="button" class="btn btn-small" data-action="remove">削除</button>
            </div>
          </div>`,
        )
        .join('')
    : '<div class="empty">まだ荷物がありません。上の種類ボタンを押してください。</div>';
  updateSteps();
}

$('item-rows').addEventListener('input', (e) => {
  if (!e.target.classList.contains('item-note')) return;
  items[Number(e.target.closest('.item-row').dataset.index)].note = e.target.value;
});

$('item-rows').addEventListener('click', async (e) => {
  const button = e.target.closest('button[data-action]');
  if (!button) return;
  const index = Number(button.closest('.item-row').dataset.index);
  if (button.dataset.action === 'remove') {
    items.splice(index, 1);
  } else {
    const photo = await capture();
    if (!photo) return toast('カメラが使えないため撮影できません', 'ng');
    items[index].photo = photo;
    items[index].preview = URL.createObjectURL(photo);
  }
  renderItems();
});

// ---------- 確定 ----------
function formError(message) {
  $('form-error').hidden = !message;
  $('form-error').textContent = message ?? '';
}

$('checkin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  formError(null);
  const staffId = requireStaff();
  if (!staffId) return formError('右上の「担当スタッフ」を選んでください。');
  if (!$('guest-name').value.trim()) {
    $('guest-name').focus();
    return formError('お名前を入力してください。');
  }
  if (items.length === 0) return formError('荷物を1点以上追加してください。');

  const button = $('submit-btn');
  button.disabled = true;
  button.textContent = '登録しています…';
  try {
    const { deposit, mail } = await api('/deposits', {
      method: 'POST',
      body: {
        guest_name: $('guest-name').value,
        guest_email: $('guest-email').value,
        guest_phone: $('guest-phone').value,
        note: $('deposit-note').value,
        event_id: prereg?.event_id ?? state.eventId, // 宴会が決まっている事前登録なら、その宴会
        preregistration_id: prereg?.prereg_id ?? null,
        staff_id: staffId,
        items: items.map((it) => ({ item_type_id: it.typeId, note: it.note })),
      },
    });
    // 写真をアップロード（荷物の順番は登録順と同じ）
    let photoErrors = 0;
    for (const [i, item] of deposit.items.entries()) {
      if (!items[i].photo) continue;
      try {
        const { photo_id } = await api(`/items/${item.item_id}/photos`, { method: 'POST', image: items[i].photo });
        item.photo_ids = [photo_id];
      } catch (err) {
        console.error(err);
        photoErrors += 1;
      }
    }
    if (photoErrors) toast(`写真 ${photoErrors} 枚のアップロードに失敗しました`, 'ng');
    showResult(deposit, mail);
  } catch (err) {
    formError(err.message);
    showError(err);
  } finally {
    button.disabled = false;
    button.textContent = 'お預かりを確定する';
  }
});

// ---------- 確定後 ----------
function mailText(deposit, mail) {
  if (mail.sent) return `✉ ${deposit.guest_email} に引換券を送信しました。`;
  if (!deposit.guest_email) return 'メールアドレスがないため、このQRをお客様のスマートフォンで撮影していただいてください。';
  return `⚠ メールを送信できませんでした（${mail.reason}）。このQRを撮影していただいてください。`;
}

function showResult(deposit, mail) {
  lastDeposit = deposit;
  $('checkin-form').hidden = true;
  $('result').hidden = false;
  $('ticket-qr').src = qrUrl(deposit.ticket_token);
  $('result-guest').textContent = `${deposit.guest_name} 様（${deposit.items.length}点）`;
  $('mail-status').textContent = prereg
    ? 'お客様の事前登録QRで、そのままお引き取りできます（このQRは渡さなくても大丈夫です）。'
    : mailText(deposit, mail);
  $('resend-btn').hidden = !deposit.guest_email;
  $('ticket-link').href = deposit.ticket_url;
  $('print-btn').href = `/label.html?deposit=${deposit.deposit_id}`;
  stickers.clear();
  stickerTarget = null;
  renderResultItems();
  focusInput('sticker-input');
  if (deposit.items.some((it) => !it.location_code)) {
    toast('空いている棚がない荷物があります。責任者に確認してください。', 'ng');
  }
  updateSteps();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- タグ（シール）を貼って読み取る ----------
/** このお預かりで読み取ったシール：item_id → 短い番号 */
const stickers = new Map();
/** 「読み直す」を押した荷物（なければ、まだシールのない最初の荷物） */
let stickerTarget = null;
const nextStickerItem = () =>
  lastDeposit?.items.find((it) => it.item_id === stickerTarget) ?? lastDeposit?.items.find((it) => !stickers.has(it.item_id));
const allStickered = () => !!lastDeposit && lastDeposit.items.every((it) => stickers.has(it.item_id));

function renderResultItems() {
  const deposit = lastDeposit;
  const next = nextStickerItem();
  $('tag-count').textContent = `タグ ${stickers.size} / ${deposit.items.length}`;
  $('sticker-row').hidden = allStickered() && stickerTarget == null;
  $('result-items').innerHTML = deposit.items
    .map((it, i) => {
      const code = stickers.get(it.item_id);
      return `<div class="item-card ${code ? 'verified' : ''} ${next?.item_id === it.item_id ? 'next-tag' : ''}" data-id="${it.item_id}">
        <div class="photo">${photoHtml(it.photo_ids, it.item_type)}</div>
        <div class="body">
          <div class="row">
            <span class="type">${iconFor(it.item_type)} ${esc(it.item_type)}（${i + 1}/${deposit.items.length}）</span>
            ${it.location_code
              ? `<span class="shelf-code">${esc(it.location_code)}</span>`
              : '<span class="shelf-code none">空き棚なし</span>'}
          </div>
          ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
          <div class="row tag-state">
            ${code ? `<span class="badge ok">✓ タグ No.${esc(code)}</span>` : next?.item_id === it.item_id ? '<span class="badge gold">次に読み取るタグ</span>' : '<span class="badge">タグ未登録</span>'}
            ${code ? '<button type="button" class="btn-link" data-action="redo">貼り直す</button>' : ''}
          </div>
        </div>
      </div>`;
    })
    .join('');
}

// 読み取ったシールを、次の荷物（または「貼り直す」を押した荷物）に登録する
async function assignSticker(code) {
  const item = nextStickerItem();
  if (!item) return toast('すべての荷物にタグを登録しました', 'ok');
  try {
    const res = await api(`/items/${item.item_id}/tag`, { method: 'POST', body: { tag: code } });
    item.tag_token = res.tag_token;
    stickers.set(item.item_id, tagCode(res.tag_token));
    stickerTarget = null;
    beep(true);
    renderResultItems();
    if (allStickered()) toast('すべての荷物にタグを登録しました。棚へ収納してください');
  } catch (err) {
    beep(false);
    showError(err);
  }
}

$('sticker-input').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const value = e.target.value.trim();
  e.target.value = '';
  if (value) assignSticker(value);
});
$('sticker-cam').addEventListener('click', () => {
  openScanner({
    title: '荷物に貼ったタグを読み取る',
    hint: '貼ったシールの QR を枠の中に写してください。続けて次の荷物も読み取れます',
    continuous: true,
    onCode: async (code) => {
      await assignSticker(code);
      return allStickered() ? 'close' : undefined;
    },
  });
});
$('result-items').addEventListener('click', (e) => {
  if (!e.target.matches('[data-action="redo"]')) return;
  stickerTarget = Number(e.target.closest('.item-card').dataset.id);
  stickers.delete(stickerTarget);
  renderResultItems();
  focusInput('sticker-input');
});

$('resend-btn').addEventListener('click', async () => {
  try {
    const mail = await api(`/deposits/${lastDeposit.deposit_id}/send-ticket`, { method: 'POST' });
    $('mail-status').textContent = mailText(lastDeposit, mail);
    toast(mail.sent ? 'メールを送信しました' : mail.reason, mail.sent ? 'ok' : 'ng');
  } catch (err) {
    showError(err);
  }
});

$('next-btn').addEventListener('click', () => {
  if (!allStickered() && !confirm('タグを読み取っていない荷物があります。\nこのまま次のお客様へ進みますか？\n（シールがない場合は「タグを印刷する」を使ってください）')) return;
  items = [];
  lastDeposit = null;
  $('checkin-form').reset();
  $('checkin-form').hidden = false;
  $('result').hidden = true;
  clearPrereg();
  renderItems();
  focusInput('prereg-input');
  window.scrollTo({ top: 0 });
});

renderItems();
// 事前登録の一覧（prereg.html）から来たとき：?prereg=<トークン>
const fromList = new URLSearchParams(location.search).get('prereg');
if (fromList) loadPrereg(fromList);
else focusInput('prereg-input');
