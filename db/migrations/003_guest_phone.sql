-- =====================================================================
-- マイグレーション 003：お客様の電話番号
--
-- お引き取りのとき、同じ名前のお客様を区別するために電話番号で検索できるようにする。
-- 保存するのは数字だけ（ハイフンなし）。海外の番号は先頭に + を付ける。
-- 個人情報：返却から30日後に削除する（db/queries.sql のクエリ8）。
-- =====================================================================

BEGIN;
INSERT INTO schema_migrations (version) VALUES ('003_guest_phone');

ALTER TABLE deposits ADD COLUMN guest_phone TEXT
  CHECK (guest_phone ~ '^\+?[0-9]{6,15}$');

-- お引き取りで「下4桁」で探すため（保管中のお預かりだけ）
CREATE INDEX deposits_phone_last4_idx ON deposits (right(guest_phone, 4))
  WHERE guest_phone IS NOT NULL AND status IN ('stored', 'partially_returned');

COMMIT;
