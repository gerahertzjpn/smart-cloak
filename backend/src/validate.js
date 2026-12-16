// 入力チェックと、値を整える小さな関数（api.js・prereg.js で共通）。
// エラーは HttpError（ステータスと日本語のメッセージ）で投げると、server.js がそのまま画面に返す。

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9]{6,15}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// スキャナーで読んだ文字列やURLから UUID（引換券・タグ・事前登録のトークン）を取り出す
export const extractUuid = (value) => {
  const m = String(value ?? '').match(UUID_RE);
  return m ? m[0].toLowerCase() : null;
};

export const toId = (value, label) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `${label}が正しくありません`);
  return n;
};
export const optionalId = (value, label) => (value == null || value === '' ? null : toId(value, label));

export const text = (value, label, { required = false, max = 200 } = {}) => {
  const s = typeof value === 'string' ? value.trim() : '';
  if (required && !s) throw new HttpError(400, `${label}を入力してください`);
  if (s.length > max) throw new HttpError(400, `${label}は${max}文字以内で入力してください`);
  return s || null;
};

export const tokenParam = (value, label) => {
  const token = extractUuid(value);
  if (!token) throw new HttpError(400, `${label}を読み取れませんでした`);
  return token;
};

export const email = (value) => {
  const s = text(value, 'メールアドレス', { max: 254 });
  if (s && !EMAIL_RE.test(s)) throw new HttpError(400, 'メールアドレスの形式が正しくありません');
  return s;
};

// 電話番号を「数字だけ（海外は先頭に +）」にする。全角・ハイフン・空白・かっこは取り除く。
export function normalizePhone(value, { required = false } = {}) {
  const s = String(value ?? '').normalize('NFKC').replace(/[\s\-‐−ー()（）.]/g, '');
  if (!s) {
    if (required) throw new HttpError(400, '電話番号を入力してください');
    return null;
  }
  if (!PHONE_RE.test(s)) throw new HttpError(400, '電話番号の形式が正しくありません');
  return s;
}

// 画面に出すときは下4桁だけ（同じ名前のお客様を見分けるため）
export const maskPhone = (phone) => (phone ? `***-${String(phone).slice(-4)}` : null);

// 検索語が電話番号らしければ数字を返す（4桁以上の数字だけのとき）。そうでなければ null。
export function phoneQuery(value) {
  const s = String(value ?? '').normalize('NFKC').replace(/[\s\-‐−ー()（）+]/g, '');
  return /^[0-9]{4,15}$/.test(s) ? s : null;
}

// ---------- 日付（日本時間。日本には夏時間がないので UTC に9時間足せばよい） ----------

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
export const jstDate = (time) => new Date(new Date(time).getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
export const jstToday = (now = Date.now()) => jstDate(now);
export function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
// 'YYYY-MM-DD'（'YYYY/MM/DD' も可）を検査して 'YYYY-MM-DD' で返す
export function dateParam(value, label, { required = true } = {}) {
  const s = String(value ?? '').normalize('NFKC').trim().replace(/\//g, '-');
  if (!s) {
    if (required) throw new HttpError(400, `${label}を入力してください`);
    return null;
  }
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const iso = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
  if (!DATE_RE.test(iso) || Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) || addDays(iso, 0) !== iso) {
    throw new HttpError(400, `${label}が正しくありません`);
  }
  return iso;
}

// 予約番号の比較用：半角・大文字にし、英数字以外を取り除く（'R-0012' と 'r0012' を同じとみなす）
export const normalizeRef = (value) => String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^0-9A-Z]/g, '');
