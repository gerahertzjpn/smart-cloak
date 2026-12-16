# API：画面とサーバー間の取り決め

> 変更は `frontend/` 担当と `backend/` 担当の合意があるときのみ行います。
> 実装：`backend/src/api.js`　／　テスト：`backend/test/api.test.js`

- すべて JSON（写真のアップロードと取得、QR画像だけは画像）。
- エラー時は HTTP ステータス 400 / 404 / 409 などと `{ "error": "日本語のメッセージ" }` を返す。
  画面はこのメッセージをそのまま表示してよい。
- `STAFF_PASSCODE` が設定されている場合、「お客様向け」以外はスタッフ用パスコード（HTTP Basic 認証）が必要。

## お客様向け（パスコード不要）

| メソッドとパス                      | 内容                                   | 返すもの |
|-------------------------------------|----------------------------------------|----------|
| `GET /api/public/tickets/{token}`   | 引換券ページ用（メールアドレスは返さない） | `guest_name, event_name, item_count, stored_count, status, received_at, ticket_token` |
| `GET /api/qr.svg?data=...`          | QRコードの画像（SVG）                  | 画像 |
| `GET /t/{token}`                    | お客様用の引換券ページ（HTML）          | 画面 |
| `GET /api/public/events/{public_token}` | 宴会ごとの事前登録リンク用 | `name, venue, starts_at, event_date, opens_at, open, closed` |
| `POST /api/public/preregistrations` | 事前登録。送るもの：`guest_name, guest_phone, guest_email?, note?, consent: true, website`（空であること）に加えて、宴会のリンクなら `event_token`、それ以外は `guest_type`（`banquet`/`hotel`/`other`）と `visit_date`（今日〜3日後） | 201 `{ prereg_token, url, mail: { sent, reason? } }`（メールアドレスがあれば、QRのページのリンクをメールで送る。送れなくても登録は成功） |
| `GET /api/public/preregistrations/{token}` | 事前登録QRのページ用（電話・メールは返さない） | `prereg_token, guest_name, guest_type, event_name, event_starts_at, valid_from, valid_until, state, item_count, stored_count` |
| `POST /api/public/preregistrations/lookup` | ホテルの予約番号で呼び出す。送るもの：`booking_ref, phone_last4` | `{ prereg_token, url }`。見つからなければ 404（理由は分けない） |
| `GET /pre`、`GET /r/{token}`        | 事前登録フォーム、事前登録QRのページ（HTML） | 画面 |

## スタッフ向け

| 業務              | メソッドとパス                                       | 送るもの                                   | 返すもの |
|-------------------|------------------------------------------------------|--------------------------------------------|----------|
| 初期表示          | `GET /api/meta`                                      | —                                          | `staff, itemTypes, events, mailEnabled, storage, db` |
| イベント登録      | `POST /api/events`                                   | `name, venue, starts_at`                   | 登録したイベント（`public_token` つき） |
| お預かり          | `POST /api/deposits`                                 | `guest_name, guest_email?, guest_phone?, note?, event_id?, preregistration_id?, staff_id, items: [{item_type_id, note?}]` | `{ deposit, mail: {sent, reason?} }` |
| タグ（シール）の登録 | `POST /api/items/{item_id}/tag`                  | `tag`（貼ったシールの QR。URL でも可）     | `{ item_id, tag_token }`。使用済みのシールは 409、お客様の QR（引換券・事前登録）は 400 |
| 写真              | `POST /api/items/{item_id}/photos`                   | 画像そのもの（`image/jpeg` か `image/png`、8MB まで） | `{ photo_id }` |
| 写真の表示        | `GET /api/photos/{photo_id}`                         | —                                          | 画像 |
| お預かりの取得    | `GET /api/deposits/{deposit_id}`                     | —                                          | deposit（下記） |
| 名前・電話で検索  | `GET /api/deposits?q=名前または電話番号`             | —（4桁以上の数字なら電話番号の全部または下の桁で検索） | 保管中のお預かりの一覧（電話番号は `guest_phone_masked`：`***-1234` だけ） |
| メール再送        | `POST /api/deposits/{deposit_id}/send-ticket`        | —                                          | `{ sent, reason? }` |
| お引き取り受付    | `GET /api/tickets/{token}?staff_id=`                 | —（token はスキャンした文字列やURLでも可。事前登録QRでも可） | deposit（下記）。事前登録QRで、保管中が0件なら 404、2件以上なら 409 |
| 照合              | `POST /api/tickets/{token}/verify`                   | `tag, staff_id`                            | `{ match, result: ok/mismatch/not_found, item_id?, already_returned?, message }` |
| お渡し            | `POST /api/tickets/{token}/items/{item_id}/return`   | `staff_id, method: "tag" または "photo"`    | `{ item_id, status, deposit_status, remaining }` |
| 事前登録の読み取り | `GET /api/preregistrations/{token}`                 | —（token はスキャンした文字列や URL でも可） | 事前登録の全項目＋`event_name, expired, active_deposits, deposit_count, url` |
| 事前登録の一覧    | `GET /api/preregistrations?event_id=&date=&q=`       | —（`event_id` があればその宴会の全件、なければ `date`（初期値：今日）に有効なもの。`q` は名前・電話番号） | 一覧（電話番号は `guest_phone_masked` だけ） |
| 予約データの取り込み | `POST /api/preregistrations/import`               | `{ rows: [{ line?, booking_ref, guest_name, guest_phone?, guest_email?, valid_from, valid_until }] }`（1000件・1MB まで。`line` は CSV の行番号） | `{ created, updated, errors: [{ row, message }], rows: [{ booking_ref, guest_name, url }] }` |
| 棚の状況          | `GET /api/locations`                                 | —                                          | `{ shelves: [...棚と中の荷物], unassigned: [...] }` |
| 保管中の荷物      | `GET /api/items?event_id=&item_type_id=`             | —                                          | 荷物の一覧（写真ID・棚・お客様名つき） |

### deposit の形

```json
{
  "deposit_id": 3,
  "ticket_token": "7397820e-....",
  "ticket_url": "https://.../t/7397820e-....",
  "guest_name": "高橋 健",
  "guest_email": null,
  "guest_phone": "09012345678",
  "note": null,
  "status": "stored",
  "event_id": 1,
  "event_name": "山田家・佐藤家 披露宴",
  "received_by_name": "佐藤",
  "received_at": "2026-11-25T02:00:00.000Z",
  "items": [
    {
      "item_id": 4,
      "tag_token": "71eb3a30-....",
      "item_type": "キャリー",
      "size_class": "L",
      "location_code": "A-2",
      "status": "stored",
      "note": null,
      "photo_ids": [1]
    }
  ]
}
```

## 大事なルール

- **お渡しの前に照合が必要**：`method: "tag"` は、直近1時間以内にそのタグを `verify` で
  照合OKにしていないと 409 になる。
- **タグ脱落時**：`method: "photo"` で、写真とお客様への確認によりお渡しできる（記録が残る）。
- **棚の割り当て**：荷物の種類のサイズ（S/M/L）の空き棚を選ぶ。空いていなければ大きい棚、
  それもなければ `location_code: null`（画面に「空き棚なし」と表示）。
- **電話番号**：全角・ハイフン・空白は取り除き、数字だけで保存する（海外の番号は先頭に `+`）。形式が違えば 400。
- **事前登録**：
  - 72時間ルール：宴会のリンクは開始の72時間前から宴会の日の終わりまで、それ以外はご利用日が今日〜3日後のときだけ登録できる。
  - 期限切れ（`valid_until` が今日より前）でも、スタッフはお預かりに使える（画面に注意を表示）。取り消し済みは 400。
  - お客様向けの API は、同じ IP から10分に10回まで（超えたら 429）。
  - 予約データの取り込み：正しい行は取り込み、エラーの行は理由を返す。同じ予約番号（英数字だけで比較）は更新。取り消し済みは更新しない。
  - 予約番号での呼び出し：取り込んだ予約に電話番号がないと使えない。期限切れ・取り消し済みは見つからない。
  - `GET /api/public/preregistrations/{token}` の `state`：`upcoming`／`today`／`stored`／`returned`／`expired`／`cancelled`。
- **QRの中身**：引換券QR＝`ticket_token`、荷物タグQR＝`tag_token`、事前登録QR＝`/r/{prereg_token}` の URL（いずれもUUID）。
