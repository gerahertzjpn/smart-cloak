# 実装計画：事前登録（プレチェックイン）と電話番号

> 設計書：`docs/specs/2026-12-09-preregistration-design.md`（この計画は設計書と一緒に読む）

**目的**　宴会の出席者が事前登録で QR を受け取り、カウンターでは読み取るだけでお客様情報が入るようにする。電話番号で検索できるようにする。

**作り方**　DB は新しいマイグレーション 2 つ（003・004）。サーバーは入力チェックを `validate.js` にまとめ、事前登録の API を `prereg.js` に分ける。画面はお客様向け 2 ページ（`pre.html`・`pass.html`）とスタッフ向け 2 ページ（`prereg.html`・`poster.html`）を追加し、お預かり・お引き取りを変更する。

**技術**　Node.js 24 + Express 5、PGlite / PostgreSQL 16、素の HTML・CSS・JS（新しいライブラリは使わない）。

## 全体の決まり

- 識別子は英語、コメント・文言・コミットは日本語（AGENTS.md）。
- SQL の値は `$1` などのパラメータ。お客様の入力を HTML に入れるときは `esc()`。
- 日付は日本時間（`jstToday()`）。72時間ルールは設計書 9-1 の表のとおり。
- 電話番号：NFKC → `-`・空白・かっこを削除 → `^\+?[0-9]{6,15}$`。表示は `***-1234`。
- 既存のマイグレーションは変更しない。レコードは削除しない。
- `backend/` を変えたら `cd backend && npm test`。API を変えたら `docs/api.md` も更新する。

## 特に確認すること（テストで押さえる）

1. 公開 API が電話番号・メールアドレスを返さない → `prereg.test.js` で確認。
2. 期限切れ・取り消し済みの事前登録は、お客様のページで QR を出さず、B でも見つからない → テストで確認。
3. 全角の電話番号（`０９０－１２３４－５６７８`）も受け付ける → `phone.test.js`。
4. 事前登録 QR をお引き取りで読んだとき、保管中が 0 件・2 件以上の場合 → 404・409 をテスト。
5. 同じ予約番号の再取り込みで二重登録にならない → `import.test.js`。

---

## PR ①　電話番号（ブランチ `feature/guest-phone`）

### タスク 1：マイグレーション 003 と DB のチェック
- 作成：`db/migrations/003_guest_phone.sql`（設計書 7-1 のとおり）
- 変更：`db/tests/smoke.sql`（形式違いの電話番号は CHECK 違反）、`db/seed_test.sql`（山田様に `09012345678`）、`db/queries.sql`（クエリ8：返却30日後に `guest_phone` を NULL）、`docs/db.md`

### タスク 2：入力チェックの共通化と電話番号
- 作成：`backend/src/validate.js` … `HttpError`、`extractUuid`、`toId`、`optionalId`、`text`、`tokenParam`、`EMAIL_RE`、
  `normalizePhone(value, { required }) -> string|null`、`maskPhone(phone) -> string|null`、
  `jstToday(now = Date.now()) -> 'YYYY-MM-DD'`、`addDays(dateStr, n) -> 'YYYY-MM-DD'`
- 変更：`backend/src/api.js`（validate.js を使う。`HttpError`・`extractUuid` は再 export）
  - `POST /api/deposits` に `guest_phone?`
  - `GET /api/deposits?q=`：`q` を数字に整えて 4 桁以上なら電話番号で検索（`guest_phone LIKE '%' || $1`）、それ以外は名前。結果に `guest_phone_masked`
  - `loadDeposit` が `guest_phone` を返す
- 作成：`backend/test/helpers.js`（`startTestApp()`、`call()` を api.test.js から移す）、`backend/test/phone.test.js`
  - 全角・ハイフンつきで保存すると `09012345678` になる／`abc` は 400「電話番号の形式が正しくありません」
  - `q=5678` と `q=090-1234-5678` で見つかり、`guest_phone_masked === '***-5678'`

### タスク 3：画面
- `checkin.html/js`：「電話番号」欄（任意、説明「お引き取りの際、お名前と一緒に検索に使えます」）
- `checkout.html/js`：検索欄「お名前 または 電話番号（下4桁でも可）」、結果に `***-5678`
- `docs/api.md`、`README.md`

## PR ②　事前登録（ブランチ `feature/preregistration-form`、PR ① の後）

### タスク 4：マイグレーション 004
- 作成：`db/migrations/004_preregistration.sql`（設計書 7-2 のとおり）
- 変更：`db/seed_test.sql`（宴会の事前登録 1 件：`valid_from = CURRENT_DATE - 1`、`valid_until = CURRENT_DATE + 1`、電話 `08011112222`）、
  `db/tests/smoke.sql`・`permissions.sql`（app_user は preregistrations を INSERT できるが DELETE できない）、`db/queries.sql`（クエリ9）、`docs/db.md`

### タスク 5：事前登録の API
- 作成：`backend/src/ratelimit.js` … `createRateLimiter({ limit, windowMs }) -> (key: string) => boolean`
- 作成：`backend/src/prereg.js` … `addPreregRoutes(r, { db, baseUrl, limiter })`（設計書 8-1・8-2 の事前登録の API）
  - `preregState(row, today) -> 'upcoming'|'today'|'stored'|'returned'|'expired'|'cancelled'`（設計書 8-1 の順番）
  - 宴会のリンク：`opens_at = starts_at - 72時間`、宴会の日（日本時間）の翌日から `closed`
- 変更：`api.js`（`POST /api/deposits` に `preregistration_id?`、`GET /api/tickets/:token` が事前登録のトークンも受け付ける、`/meta` の events に `public_token`）、
  `server.js`（`/pre`、`/r/:token`、`createApp({ rateLimit })`）、`auth.js`（`PUBLIC_PATHS`）
- 作成：`backend/test/prereg.test.js`
  - 宴会のリンクで登録 → 201、`url` が `/r/` を含む
  - ホテル：`visit_date` が今日+4 日・昨日は 400、同意なし 400、`website` 入力ありで 400
  - 公開の取得に `guest_phone`・`guest_email` が含まれない、`state === 'today'`
  - スタッフの取得（URL のまま）、お預かりで `preregistration_id` → `GET /api/tickets/{prereg_token}` が同じお預かりを返す
  - 保管中 0 件で 404、2 件で 409、回数制限超過で 429、開始 4 日前の宴会のリンクで 400

### タスク 6：お客様向けの画面
- 作成：`frontend/pre.html`・`js/pre.js`（設計書 6-1。`?e=` があれば宴会を表示、なければ種類と日付）
- 作成：`frontend/pass.html`・`js/pass.js`（状態ごとの文言、「QRコードを保存」：SVG → canvas → PNG。`navigator.share` が使えれば共有）

### タスク 7：スタッフ向けの画面
- `checkin.html/js`：「事前登録のQRコードをお持ちの方」（入力欄＋カメラ）、自動入力、注意表示、解除
- 作成：`frontend/prereg.html`・`js/prereg.js`（宴会のリンク・QR・件数、一覧と検索）、`poster.html`・`js/poster.js`
- `common.js` のメニューに「事前登録」、`index.html` にカード、`docs/api.md`、`README.md`、`frontend/README.md`、`docs/tasks.md`

## PR ③　ホテルの予約データ（追加機能、ブランチ `feature/hotel-bookings`）

### タスク 8：取り込みと予約番号での呼び出し
- `prereg.js`：`POST /api/preregistrations/import`（1MB まで、1000 行まで）、`POST /api/public/preregistrations/lookup`
- `normalizeRef(s) -> string`（NFKC・大文字・英数字のみ）
- 作成：`backend/test/import.test.js`（新規・更新・エラー行、B：一致／下4桁違い 404／期限切れ 404）
- 画面：`prereg.html` に CSV の取り込み（UTF-8 → だめなら Shift_JIS）とリンク付き CSV のダウンロード、`pre.html` に「ホテルの予約番号をお持ちの方」
- 作成：`docs/samples/hotel_bookings_demo.csv`

## 最後に
- 自分のPC（PGlite）で、スマホの幅で一連の流れを確認する（設計書 11 章）。
- 各 PR：`npm test` が通ること。PR は ① → ② → ③ の順にマージする。
