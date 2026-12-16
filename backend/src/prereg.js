// 事前登録（プレチェックイン）の API。apiRouter（api.js）から呼ばれる。
// 設計：docs/specs/2026-12-09-preregistration-design.md ／ 取り決め：docs/api.md
// SQL の値は必ず $1, $2 のパラメータで渡す（文字列連結しない）。
import {
  HttpError, extractUuid, optionalId, text, tokenParam, email, normalizePhone, maskPhone, phoneQuery,
  jstDate, jstToday, addDays, dateParam, normalizeRef,
} from './validate.js';

const GUEST_TYPES = ['banquet', 'hotel', 'other'];
const ADVANCE_DAYS = 3; // 72時間ルール：お客様が自分で登録できるのは、ご利用日の3日前から
const OPENS_BEFORE_MS = 72 * 60 * 60 * 1000; // 宴会のリンク：開始の72時間前から受け付ける
const MAX_IMPORT_ROWS = 1000;
// 予約番号を比べるときの SQL（validate.js の normalizeRef と同じ整え方）
const REF_SQL = `upper(regexp_replace(p.booking_ref, '[^0-9A-Za-z]', '', 'g'))`;

// 日付は 'YYYY-MM-DD' の文字列で受け取る（DATE 型をそのまま JS の Date にすると時差でずれるため）
const PREREG_SELECT = `
  SELECT p.prereg_id, p.prereg_token, p.source, p.guest_type, p.event_id, p.booking_ref,
         p.guest_name, p.guest_phone, p.guest_email, p.note, p.status,
         to_char(p.valid_from, 'YYYY-MM-DD') AS valid_from,
         to_char(p.valid_until, 'YYYY-MM-DD') AS valid_until,
         p.created_at, e.name AS event_name, e.starts_at AS event_starts_at,
         (SELECT COUNT(*)::int FROM deposits d WHERE d.preregistration_id = p.prereg_id) AS deposit_count,
         (SELECT COUNT(*)::int FROM deposits d WHERE d.preregistration_id = p.prereg_id
                                                AND d.status IN ('stored', 'partially_returned')) AS active_deposits,
         (SELECT COUNT(*)::int FROM items i JOIN deposits d ON d.deposit_id = i.deposit_id
           WHERE d.preregistration_id = p.prereg_id) AS item_count,
         (SELECT COUNT(*)::int FROM items i JOIN deposits d ON d.deposit_id = i.deposit_id
           WHERE d.preregistration_id = p.prereg_id AND i.status = 'stored') AS stored_count
    FROM preregistrations p LEFT JOIN events e ON e.event_id = p.event_id`;

// お客様のページに出す状態。判定の順番は設計書 8-1 のとおり。
export function preregState(p, today = jstToday()) {
  if (p.status === 'cancelled') return 'cancelled';
  if (p.valid_until < today) return 'expired';
  if (p.stored_count > 0) return 'stored';
  if (p.deposit_count > 0) return 'returned';
  if (p.valid_from <= today) return 'today';
  return 'upcoming';
}

// 宴会のリンクの受付期間：開始の72時間前から、宴会の日（日本時間）の終わりまで
export function eventWindow(event, now = Date.now()) {
  const startsAt = new Date(event.starts_at).getTime();
  const eventDate = jstDate(startsAt);
  const opensAt = new Date(startsAt - OPENS_BEFORE_MS);
  return {
    event_date: eventDate,
    opens_at: opensAt.toISOString(),
    open: now >= opensAt.getTime() && jstToday(now) <= eventDate,
    closed: jstToday(now) > eventDate,
  };
}

const fmtJst = (iso) =>
  new Date(iso).toLocaleString('ja-JP', {
    month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo',
  });

export async function loadPrereg(q, token) {
  const [p] = await q(`${PREREG_SELECT} WHERE p.prereg_token = $1`, [token]);
  return p ?? null;
}

export function addPreregRoutes(r, { db, baseUrl, allowRequest, mailer }) {
  const passUrl = (req, token) => `${baseUrl(req)}/r/${token}`;

  // 事前登録の確認メール。送れなくても登録は成功にする（QRは画面に出ているため）。
  async function sendPreregMail({ to, guestName, eventId, validFrom, passUrl: url }) {
    if (!to) return { sent: false, reason: 'メールアドレスが未入力です' };
    if (!mailer?.enabled) return { sent: false, reason: 'メール送信が未設定です' };
    try {
      const [event] = eventId ? await db.query('SELECT name FROM events WHERE event_id = $1', [eventId]) : [];
      const [, m, d] = validFrom.split('-').map(Number);
      await mailer.sendPrereg({ to, guestName, eventName: event?.name, dateText: `${m}月${d}日`, passUrl: url });
      return { sent: true };
    } catch (err) {
      console.error('[mail] 事前登録のメールを送れませんでした', err);
      return { sent: false, reason: 'メール送信に失敗しました' };
    }
  }

  async function eventByToken(value) {
    const token = extractUuid(value);
    const [event] = token
      ? await db.query('SELECT event_id, name, venue, starts_at FROM events WHERE public_token = $1', [token])
      : [];
    if (!event) throw new HttpError(404, 'このリンクは使用できません');
    return event;
  }

  // ===== お客様向け（パスコード不要） =====

  // 宴会ごとのリンク（/pre?e=…）を開いたとき
  r.get('/public/events/:token', async (req, res) => {
    const event = await eventByToken(req.params.token);
    res.json({ name: event.name, venue: event.venue, starts_at: event.starts_at, ...eventWindow(event) });
  });

  // 事前登録フォームの送信
  r.post('/public/preregistrations', async (req, res) => {
    if (!allowRequest(`register:${req.ip}`)) throw new HttpError(429, 'しばらくしてからもう一度お試しください');
    const body = req.body ?? {};
    if (body.website) throw new HttpError(400, '送信できませんでした'); // 見えない入力欄（自動投稿プログラム対策）
    if (body.consent !== true) throw new HttpError(400, '個人情報の取り扱いに同意してください');
    const guestName = text(body.guest_name, 'お名前', { required: true, max: 100 });
    const guestPhone = normalizePhone(body.guest_phone, { required: true });
    const guestEmail = email(body.guest_email);
    const note = text(body.note, 'ご要望', { max: 500 });

    let guestType, eventId = null, validFrom;
    if (body.event_token) {
      const event = await eventByToken(body.event_token);
      const window = eventWindow(event);
      if (window.closed) throw new HttpError(400, 'この宴会の事前登録は終了しました');
      if (!window.open) throw new HttpError(400, `事前登録は ${fmtJst(window.opens_at)} から受け付けます`);
      guestType = 'banquet';
      eventId = event.event_id;
      validFrom = window.event_date;
    } else {
      guestType = GUEST_TYPES.includes(body.guest_type) ? body.guest_type : null;
      if (!guestType) throw new HttpError(400, 'ご利用の種類を選んでください');
      validFrom = dateParam(body.visit_date, 'ご利用日');
      const today = jstToday();
      if (validFrom < today || validFrom > addDays(today, ADVANCE_DAYS)) {
        throw new HttpError(400, 'ご利用日は、今日から3日後までの日付を選んでください');
      }
    }

    const [row] = await db.query(
      `INSERT INTO preregistrations (source, guest_type, event_id, guest_name, guest_phone, guest_email, note,
                                     valid_from, valid_until, consent_at)
       VALUES ('self', $1, $2, $3, $4, $5, $6, $7, $7, now())
       RETURNING prereg_token`,
      [guestType, eventId, guestName, guestPhone, guestEmail, note, validFrom],
    );
    const url = passUrl(req, row.prereg_token);
    const mail = await sendPreregMail({ to: guestEmail, guestName, eventId, validFrom, passUrl: url });
    res.status(201).json({ prereg_token: row.prereg_token, url, mail });
  });

  // 事前登録QRのページ用（電話番号・メールアドレスは返さない）
  r.get('/public/preregistrations/:token', async (req, res) => {
    const token = extractUuid(req.params.token);
    const p = token && (await loadPrereg(db.query, token));
    if (!p) throw new HttpError(404, '事前登録が見つかりません');
    res.json({
      prereg_token: p.prereg_token,
      guest_name: p.guest_name,
      guest_type: p.guest_type,
      event_name: p.event_name,
      event_starts_at: p.event_starts_at,
      valid_from: p.valid_from,
      valid_until: p.valid_until,
      state: preregState(p),
      item_count: p.item_count,
      stored_count: p.stored_count,
    });
  });

  // ===== スタッフ向け =====

  // お預かり画面で事前登録QRを読み取ったとき（token は URL のままでもよい）
  r.get('/preregistrations/:token', async (req, res) => {
    const p = await loadPrereg(db.query, tokenParam(req.params.token, '事前登録のQR'));
    if (!p) throw new HttpError(404, '事前登録が見つかりません');
    res.json({ ...p, expired: p.valid_until < jstToday(), url: passUrl(req, p.prereg_token) });
  });

  // 事前登録の一覧。event_id があればその宴会の全件、なければ date（初期値：今日）に有効なもの。
  // q：名前の一部、電話番号（4桁以上の数字）、予約番号
  r.get('/preregistrations', async (req, res) => {
    const eventId = optionalId(req.query.event_id, 'イベント');
    const date = eventId ? null : dateParam(req.query.date || jstToday(), '日付');
    const q = text(req.query.q, '検索する言葉', { max: 100 });
    const phone = phoneQuery(q);
    const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await db.query(
      `${PREREG_SELECT}
        WHERE ($1::int IS NULL OR p.event_id = $1)
          AND ($2::date IS NULL OR $2::date BETWEEN p.valid_from AND p.valid_until)
          AND ($3::text IS NULL OR p.guest_name ILIKE $3 OR p.booking_ref ILIKE $3
               OR ($4::text IS NOT NULL AND p.guest_phone LIKE '%' || $4))
        ORDER BY p.guest_name, p.prereg_id
        LIMIT 500`,
      [eventId, date, like, phone],
    );
    res.json(
      rows.map(({ guest_phone, guest_email, ...p }) => ({
        ...p,
        guest_phone_masked: maskPhone(guest_phone),
        url: passUrl(req, p.prereg_token),
      })),
    );
  });

  // ===== ホテルの予約データ（追加機能） =====

  // 予約番号＋電話番号の下4桁で、取り込んだ予約を呼び出す（お客様向け）。理由は分けずに「見つからない」と返す。
  r.post('/public/preregistrations/lookup', async (req, res) => {
    if (!allowRequest(`lookup:${req.ip}`)) throw new HttpError(429, 'しばらくしてからもう一度お試しください');
    const ref = normalizeRef(req.body?.booking_ref);
    const last4 = String(req.body?.phone_last4 ?? '').normalize('NFKC').trim();
    const notFound = new HttpError(404, 'ご予約が見つかりませんでした。入力内容をご確認ください');
    if (!ref || ref.length > 50 || !/^[0-9]{4}$/.test(last4)) throw notFound;
    const [p] = await db.query(
      `SELECT p.prereg_token FROM preregistrations p
        WHERE ${REF_SQL} = $1 AND right(p.guest_phone, 4) = $2
          AND p.status = 'active' AND p.valid_until >= $3::date
        LIMIT 1`,
      [ref, last4, jstToday()],
    );
    if (!p) throw notFound;
    res.json({ prereg_token: p.prereg_token, url: passUrl(req, p.prereg_token) });
  });

  // 予約データ（CSV を画面で読み取った JSON）の取り込み（スタッフ向け）。
  // 正しい行は取り込み、エラーの行は理由を返す。同じ予約番号がすでにあれば更新する。
  r.post('/preregistrations/import', async (req, res) => {
    const rows = req.body?.rows;
    if (!Array.isArray(rows) || rows.length === 0) throw new HttpError(400, '取り込むデータがありません');
    if (rows.length > MAX_IMPORT_ROWS) throw new HttpError(400, `一度に取り込めるのは${MAX_IMPORT_ROWS}件までです`);

    // 先にすべての行を検査する（トランザクションの途中で DB のエラーを起こさないため）
    const errors = [];
    const valid = [];
    rows.forEach((raw, i) => {
      const row = Number.isInteger(raw?.line) ? raw.line : i + 1; // 画面が送る CSV の行番号
      try {
        const bookingRef = text(raw?.booking_ref, '予約番号', { required: true, max: 50 });
        if (!normalizeRef(bookingRef)) throw new HttpError(400, '予約番号が正しくありません');
        const validFrom = dateParam(raw?.valid_from, 'チェックイン');
        const validUntil = dateParam(raw?.valid_until, 'チェックアウト');
        if (validUntil < validFrom) throw new HttpError(400, 'チェックアウトがチェックインより前です');
        valid.push({
          row,
          bookingRef,
          ref: normalizeRef(bookingRef),
          guestName: text(raw?.guest_name, '氏名', { required: true, max: 100 }),
          guestPhone: normalizePhone(raw?.guest_phone),
          guestEmail: email(raw?.guest_email),
          validFrom,
          validUntil,
        });
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        errors.push({ row, message: err.message });
      }
    });

    const result = await db.tx(async (q) => {
      let created = 0;
      let updated = 0;
      const done = [];
      for (const v of valid) {
        const [existing] = await q(`SELECT p.prereg_id, p.status FROM preregistrations p WHERE ${REF_SQL} = $1`, [v.ref]);
        let token;
        if (existing?.status === 'cancelled') {
          errors.push({ row: v.row, message: '取り消された予約のため、取り込みませんでした' });
          continue;
        }
        if (existing) {
          [{ prereg_token: token }] = await q(
            `UPDATE preregistrations
                SET guest_name = $2, guest_phone = $3, guest_email = $4, valid_from = $5, valid_until = $6,
                    updated_at = now()
              WHERE prereg_id = $1 RETURNING prereg_token`,
            [existing.prereg_id, v.guestName, v.guestPhone, v.guestEmail, v.validFrom, v.validUntil],
          );
          updated += 1;
        } else {
          [{ prereg_token: token }] = await q(
            `INSERT INTO preregistrations (source, guest_type, booking_ref, guest_name, guest_phone, guest_email,
                                           valid_from, valid_until)
             VALUES ('import', 'hotel', $1, $2, $3, $4, $5, $6) RETURNING prereg_token`,
            [v.bookingRef, v.guestName, v.guestPhone, v.guestEmail, v.validFrom, v.validUntil],
          );
          created += 1;
        }
        done.push({ booking_ref: v.bookingRef, guest_name: v.guestName, url: passUrl(req, token) });
      }
      return { created, updated, rows: done };
    });
    errors.sort((a, b) => a.row - b.row);
    res.json({ ...result, errors });
  });
}
