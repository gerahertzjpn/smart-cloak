// 事前登録の管理（スタッフ用）：宴会の事前登録リンクとQR（招待状用）、ポスター、登録したお客様の一覧
import { api, initPage, esc, fmtTime, toast, showError, qrUrl } from './common.js';
import { saveQr } from './qrsave.js';

const meta = await initPage();
const $ = (id) => document.getElementById(id);
const TYPES = { banquet: '宴会', hotel: 'ホテル宿泊', other: 'その他' };
const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const jstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

const linkFor = (event) => `${location.origin}/pre?e=${event.public_token}`;
const selectedEvent = () => meta.events.find((e) => String(e.event_id) === $('event-pick').value) ?? null;

// ---------- I. 宴会のリンク ----------
$('event-pick').innerHTML = `<option value="">選んでください</option>${meta.events
  .map((e) => `<option value="${e.event_id}">${esc(e.name)}（${esc(fmtTime(e.starts_at))}）</option>`)
  .join('')}`;
// ヘッダーで選んでいるイベントを初期値にする
const headerEvent = document.getElementById('event-select')?.value;
if (headerEvent) $('event-pick').value = headerEvent;

function showEvent() {
  const event = selectedEvent();
  $('event-link').hidden = !event;
  if (event) {
    const url = linkFor(event);
    $('link-url').value = url;
    $('link-qr').src = qrUrl(url);
    $('poster-btn').href = `/poster.html?event=${event.event_id}`;
    const opens = new Date(new Date(event.starts_at).getTime() - 72 * 3600e3);
    $('link-note').textContent = `お客様が登録できるのは ${fmtTime(opens.toISOString())} から、宴会の日の終わりまでです。`;
  }
  loadList();
}
$('event-pick').addEventListener('change', showEvent);

$('copy-btn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('link-url').value);
    toast('リンクをコピーしました');
  } catch {
    $('link-url').select();
    toast('コピーできませんでした。選択されたリンクを手でコピーしてください', 'ng');
  }
});

$('qr-save-btn').addEventListener('click', async () => {
  const event = selectedEvent();
  if (!event) return;
  try {
    await saveQr(linkFor(event), { filename: `事前登録QR_${event.name}.png`, caption: 'クロークの事前登録' });
  } catch (err) {
    showError(err);
  }
});

// ---------- II. 一覧 ----------
$('list-date').value = jstToday();

function statusBadge(p) {
  if (p.status === 'cancelled') return '<span class="badge ng">取り消し</span>';
  if (p.active_deposits > 0) return `<span class="badge ok">お預かり中 ${p.stored_count}点</span>`;
  if (p.deposit_count > 0) return '<span class="badge">返却済み</span>';
  if (p.valid_until < jstToday()) return '<span class="badge">期限切れ</span>';
  return '<span class="badge gold">未使用</span>';
}

async function loadList() {
  const event = selectedEvent();
  const params = new URLSearchParams();
  if (event) params.set('event_id', event.event_id);
  else params.set('date', $('list-date').value || jstToday());
  if ($('list-q').value.trim()) params.set('q', $('list-q').value.trim());
  $('list-date').disabled = !!event;
  try {
    const rows = await api(`/preregistrations?${params}`);
    const deposited = rows.filter((p) => p.deposit_count > 0).length;
    $('list-count').textContent = `${rows.length}人`;
    if (event) $('event-count').innerHTML = `この宴会の事前登録：<strong>${rows.length}人</strong>／お預かり済み：<strong>${deposited}人</strong>`;
    $('list').innerHTML = rows.length
      ? `<div class="result-list">${rows
          .map(
            (p) => `<div class="panel prereg-row">
              <div>
                <strong>${esc(p.guest_name)}</strong> 様　${statusBadge(p)}
                <div class="muted">${esc(TYPES[p.guest_type] ?? '')}${p.event_name ? `・${esc(p.event_name)}` : ''}
                  ・${p.valid_from === p.valid_until ? md(p.valid_from) : `${md(p.valid_from)}〜${md(p.valid_until)}`}
                  ${p.guest_phone_masked ? `・📞 ${esc(p.guest_phone_masked)}` : ''}
                  ${p.booking_ref ? `・予約番号 ${esc(p.booking_ref)}` : ''}</div>
                ${p.note ? `<div class="note">ご要望：${esc(p.note)}</div>` : ''}
              </div>
              <a class="btn btn-small" href="/checkin.html?prereg=${esc(p.prereg_token)}">お預かりへ</a>
            </div>`,
          )
          .join('')}</div>`
      : '<div class="empty">事前登録はまだありません</div>';
  } catch (err) {
    showError(err);
  }
}
$('list-form').addEventListener('submit', (e) => {
  e.preventDefault();
  loadList();
});

showEvent();
