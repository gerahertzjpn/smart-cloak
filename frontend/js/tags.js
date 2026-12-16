// タグ（シール）の印刷：A4 のラベルシールに、使い捨ての荷物タグをまとめて印刷する。
// QR の中身はここで作る UUID。お預かりのときに読み取ると、その荷物のタグとして登録される（POST /api/items/:id/tag）。
import { initPage, qrUrl, tagCode, esc } from './common.js';

await initPage();
const $ = (id) => document.getElementById(id);

// 市販のシールの寸法（mm）の目安。製品によって少し違うので、用紙の袋の寸法で「位置の調整」を直す。
const PRESETS = {
  a4_12: { label: 'A4 12面（約 84×42mm）おすすめ', cols: 2, rows: 6, w: 83.8, h: 42.3, top: 21.6, left: 21.2, gapx: 0, gapy: 0 },
  a4_24: { label: 'A4 24面（約 70×34mm）', cols: 3, rows: 8, w: 70, h: 33.9, top: 12.9, left: 0, gapx: 0, gapy: 0 },
  a4_10: { label: 'A4 10面（約 86×51mm）', cols: 2, rows: 5, w: 86.4, h: 50.8, top: 21.5, left: 18.6, gapx: 0, gapy: 0 },
  custom: { label: 'その他（寸法を自分で入れる）' },
};
const FIELDS = ['cols', 'rows', 'w', 'h', 'top', 'left', 'gapx', 'gapy'];
const STORE_KEY = 'cloak.tagSheet';

$('preset').innerHTML = Object.entries(PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('');

// 前回の設定（このPCに保存）
function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (saved) return saved;
  } catch { /* 保存できない環境でも動く */ }
  return { preset: 'a4_12', ...PRESETS.a4_12 };
}
function saveSettings(s) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* 無視 */ }
}

function readSettings() {
  const s = { preset: $('preset').value };
  for (const f of FIELDS) s[f] = Number($(f).value) || 0;
  s.cols = Math.max(1, Math.round(s.cols));
  s.rows = Math.max(1, Math.round(s.rows));
  return s;
}
function writeSettings(s) {
  $('preset').value = s.preset in PRESETS ? s.preset : 'custom';
  for (const f of FIELDS) $(f).value = s[f] ?? 0;
}

let tokens = []; // 今表示しているシールの UUID（印刷するたびに新しく作る）

function render() {
  const s = readSettings();
  saveSettings(s);
  const perSheet = s.cols * s.rows;
  const sheets = Math.min(20, Math.max(1, Number($('sheets').value) || 1));
  const skip = Math.min(perSheet - 1, Math.max(0, Number($('skip').value) || 0));
  const count = sheets * perSheet - skip;
  if (tokens.length !== count) tokens = Array.from({ length: count }, () => crypto.randomUUID());
  const qrSize = Math.min(s.h - 4, s.w * 0.5); // QR はシールの高さいっぱい（ただし幅の半分まで）
  const outline = $('outline').checked;

  let i = 0;
  const pages = [];
  for (let page = 0; page < sheets; page += 1) {
    const cells = [];
    for (let pos = 0; pos < perSheet; pos += 1) {
      if (page === 0 && pos < skip) continue;
      const token = tokens[i++];
      const col = pos % s.cols;
      const row = Math.floor(pos / s.cols);
      const x = s.left + col * (s.w + s.gapx);
      const y = s.top + row * (s.h + s.gapy);
      cells.push(`<div class="sticker ${outline ? 'outline' : ''}" style="left:${x}mm;top:${y}mm;width:${s.w}mm;height:${s.h}mm">
        <img src="${qrUrl(token)}" alt="" style="width:${qrSize}mm;height:${qrSize}mm">
        <div class="text">
          <div class="brand">LUGGAGE CLOAK</div>
          <div class="code">No.${tagCode(token)}</div>
          <div class="kind">荷物タグ・1回のみ</div>
        </div>
      </div>`);
    }
    pages.push(`<div class="sheet">${cells.join('')}</div>`);
  }
  $('sheet-list').innerHTML = pages.join('');
  $('summary').textContent = `シール ${count}枚（1枚の用紙に ${perSheet}枚）`;
  fitPreview();
}

// 画面のプレビューだけ、用紙（210mm）が画面の幅に収まるように縮小する
function fitPreview() {
  const sheetPx = (210 / 25.4) * 96;
  const avail = document.querySelector('main').clientWidth - 8;
  $('sheet-list').style.setProperty('--preview-zoom', String(Math.min(1, avail / sheetPx)));
}
window.addEventListener('resize', fitPreview);

$('preset').addEventListener('change', () => {
  const p = PRESETS[$('preset').value];
  if (p && p.cols) writeSettings({ preset: $('preset').value, ...p });
  render();
});
for (const id of [...FIELDS, 'sheets', 'skip']) {
  $(id).addEventListener('change', () => {
    if (FIELDS.includes(id)) $('preset').value = 'custom';
    render();
  });
}
$('outline').addEventListener('change', render);

// QR の画像が全部読み込まれてから印刷する。印刷したら、次の印刷用に新しい QR を作る
$('print-btn').addEventListener('click', async () => {
  const button = $('print-btn');
  button.disabled = true;
  try {
    await Promise.all([...document.querySelectorAll('.sticker img')].map((img) => img.decode().catch(() => {})));
    window.print();
  } finally {
    button.disabled = false;
    tokens = [];
    render();
  }
});

writeSettings(loadSettings());
render();
