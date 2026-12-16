// 事前登録の管理（スタッフ用）：宴会の事前登録リンクとQR（招待状用）、ポスター、登録したお客様の一覧
import { api, initPage, esc, fmtTime, toast, showError, qrUrl } from './common.js';
import { saveQr } from './qrsave.js';
import { readTextFile, parseCsv, toCsv, downloadText } from './csv.js';

const meta = await initPage();
const $ = (id) => document.getElementById(id);
const TYPES = { banquet: '宴会', hotel: 'ホテル宿泊', other: 'その他' };
const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const jstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

const origin = meta.publicUrl || location.origin; // お客様に渡すリンクは独自ドメインにする
const linkFor = (event) => `${origin}/pre?e=${event.public_token}`;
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

// ---------- III. ホテルの予約データの取り込み（追加機能） ----------
// CSV の見出し → API の項目名（日本語・英語のどちらでもよい）
const HEADERS = {
  予約番号: 'booking_ref', 氏名: 'guest_name', お名前: 'guest_name', 電話番号: 'guest_phone', メールアドレス: 'guest_email',
  チェックイン: 'valid_from', チェックイン日: 'valid_from', チェックアウト: 'valid_until', チェックアウト日: 'valid_until',
  booking_ref: 'booking_ref', guest_name: 'guest_name', guest_phone: 'guest_phone', guest_email: 'guest_email',
  valid_from: 'valid_from', valid_until: 'valid_until',
};
const REQUIRED = { booking_ref: '予約番号', guest_name: '氏名', valid_from: 'チェックイン', valid_until: 'チェックアウト' };
let importRows = [];

$('csv-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // 同じファイルをもう一度選べるように
  if (!file) return;
  $('import-result').hidden = true;
  const box = $('import-preview');
  box.hidden = false;
  try {
    const [header, ...lines] = parseCsv(await readTextFile(file));
    const keys = (header ?? []).map((h) => HEADERS[h.trim()] ?? null);
    const missing = Object.entries(REQUIRED).filter(([k]) => !keys.includes(k)).map(([, label]) => label);
    if (missing.length) {
      importRows = [];
      box.innerHTML = `<div class="alert ng">CSV の1行目に「${esc(missing.join('・'))}」の見出しがありません。</div>`;
      return;
    }
    // line：CSV の行番号（1行目は見出し）。エラーの行を知らせるときに使う
    importRows = lines.map((values, i) => {
      const row = { line: i + 2 };
      keys.forEach((k, j) => { if (k) row[k] = (values[j] ?? '').trim(); });
      return row;
    });
    box.innerHTML = `<div class="panel">
      <p><strong>${esc(file.name)}</strong>：${importRows.length}件の予約</p>
      <table class="import-table"><tr><th>行</th><th>予約番号</th><th>氏名</th><th>チェックイン</th><th>チェックアウト</th></tr>
        ${importRows.slice(0, 5).map((r) => `<tr><td>${r.line}</td><td>${esc(r.booking_ref)}</td><td>${esc(r.guest_name)}</td>
          <td>${esc(r.valid_from)}</td><td>${esc(r.valid_until)}</td></tr>`).join('')}
      </table>
      ${importRows.length > 5 ? `<p class="muted">ほか ${importRows.length - 5}件</p>` : ''}
      <div class="actions mt"><button type="button" class="btn btn-primary" id="import-btn">${importRows.length}件を取り込む</button></div>
    </div>`;
  } catch (err) {
    box.innerHTML = '<div class="alert ng">CSV を読み取れませんでした。</div>';
    console.error(err);
  }
});

$('import-preview').addEventListener('click', async (e) => {
  if (e.target.id !== 'import-btn') return;
  e.target.disabled = true;
  try {
    const result = await api('/preregistrations/import', { method: 'POST', body: { rows: importRows } });
    $('import-preview').hidden = true;
    $('import-result').hidden = false;
    $('import-result').innerHTML = `<div class="alert ${result.errors.length ? 'warn' : 'ok'}">
        新規 ${result.created}件・更新 ${result.updated}件・エラー ${result.errors.length}件
        ${result.errors.map((er) => `<div>⚠ ${er.row}行目：${esc(er.message)}</div>`).join('')}
      </div>
      ${result.rows.length ? '<button type="button" class="btn btn-primary" id="links-btn">リンク付き CSV をダウンロード（予約確認メール用）</button>' : ''}`;
    $('import-result').dataset.rows = JSON.stringify(result.rows);
    loadList();
  } catch (err) {
    showError(err);
    e.target.disabled = false;
  }
});

$('import-result').addEventListener('click', (e) => {
  if (e.target.id !== 'links-btn') return;
  const rows = JSON.parse($('import-result').dataset.rows || '[]');
  downloadText(toCsv([['予約番号', '氏名', '事前登録のリンク'], ...rows.map((r) => [r.booking_ref, r.guest_name, r.url])]),
    `事前登録リンク_${jstToday()}.csv`);
});

// デモ用：今日から使える架空の予約データ（ホテルの予約システムから出力した想定）
$('sample-btn').addEventListener('click', () => {
  const day = (n) => new Date(Date.now() + 9 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
  const names = ['鈴木 一郎', '田村 恵', '佐々木 健太', '山本 さくら', '中島 誠', '小川 美咲', '石井 拓也', '前田 由美'];
  const rows = names.map((name, i) => [
    `R-${day(0).replace(/-/g, '')}-${String(i + 1).padStart(3, '0')}`, name, `090-0000-${String(1001 + i)}`,
    `guest${i + 1}@example.com`, day(i % 3), day((i % 3) + 1 + (i % 2)),
  ]);
  downloadText(toCsv([['予約番号', '氏名', '電話番号', 'メールアドレス', 'チェックイン', 'チェックアウト'], ...rows]),
    'hotel_bookings_demo.csv');
});

showEvent();
