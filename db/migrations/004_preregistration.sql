-- =====================================================================
-- マイグレーション 004：事前登録（プレチェックイン）
--
-- お客様が事前に自分の情報を登録し、QRコード（事前登録QR）を受け取る。
-- カウンターではそのQRを読み取るだけでお客様情報が入る。
-- 設計：docs/specs/2026-12-09-preregistration-design.md
--
-- 「期限切れ」は status に保存しない（valid_until が今日より前なら期限切れ）。
-- 1つの事前登録から、有効期間中に何回でもお預かりできる（deposits.preregistration_id でつなぐ）。
-- =====================================================================

BEGIN;
INSERT INTO schema_migrations (version) VALUES ('004_preregistration');

-- 宴会ごとの事前登録リンク（/pre?e=…）用のトークン。番号ではなく UUID にして推測できないようにする
ALTER TABLE events ADD COLUMN public_token UUID UNIQUE NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE preregistrations (                 -- 事前登録（＝事前登録QR 1つ）
  prereg_id     BIGSERIAL PRIMARY KEY,
  prereg_token  UUID UNIQUE NOT NULL DEFAULT gen_random_uuid(),  -- 事前登録QR・個人リンクの中身
  source        TEXT NOT NULL CHECK (source IN ('self', 'import')),  -- お客様の入力 / 予約データの取り込み
  guest_type    TEXT NOT NULL CHECK (guest_type IN ('banquet', 'hotel', 'other')),
  event_id      INT REFERENCES events,          -- 宴会ごとのリンクから登録したとき
  booking_ref   TEXT,                           -- 予約番号（取り込みのみ）
  guest_name    TEXT NOT NULL,
  guest_phone   TEXT CHECK (guest_phone ~ '^\+?[0-9]{6,15}$'),  -- 個人情報
  guest_email   TEXT,                                           -- 個人情報
  note          TEXT,                           -- ご要望
  valid_from    DATE NOT NULL,                  -- 使える最初の日（日本時間）
  valid_until   DATE NOT NULL,                  -- 使える最後の日（日本時間）
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  consent_at    TIMESTAMPTZ,                    -- 個人情報の取り扱いに同意した日時
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_until >= valid_from),
  CHECK (source <> 'self'   OR consent_at IS NOT NULL),
  CHECK (source <> 'import' OR booking_ref IS NOT NULL)
);

-- 同じ予約を2回取り込んだら、新規ではなく更新にする
CREATE UNIQUE INDEX preregistrations_booking_ref_key ON preregistrations (booking_ref)
  WHERE booking_ref IS NOT NULL;
CREATE INDEX preregistrations_valid_idx ON preregistrations (valid_until, valid_from);
CREATE INDEX preregistrations_event_idx ON preregistrations (event_id) WHERE event_id IS NOT NULL;

-- どの事前登録からお預かりしたか（なければ NULL）
ALTER TABLE deposits ADD COLUMN preregistration_id BIGINT REFERENCES preregistrations;
CREATE INDEX deposits_prereg_idx ON deposits (preregistration_id) WHERE preregistration_id IS NOT NULL;

COMMIT;
