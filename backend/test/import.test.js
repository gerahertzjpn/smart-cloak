// ホテルの予約データの取り込み（方法 A）と、予約番号での呼び出し（方法 B）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';
import { jstToday, addDays, normalizeRef } from '../src/validate.js';

let app;
before(async () => { app = await startTestApp({ rateLimit: { limit: 1000, windowMs: 60_000 } }); });
after(() => app.stop());

const today = jstToday();
const booking = (extra = {}) => ({
  booking_ref: 'R-20261210-001', guest_name: '鈴木 一郎', guest_phone: '090-1234-0001', guest_email: 'guest3@example.com',
  valid_from: today, valid_until: addDays(today, 2), ...extra,
});

test('予約データを取り込むと、予約ごとに個人リンクができる。エラーの行は理由を返す', async () => {
  const { status, body } = await app.call('POST', '/api/preregistrations/import', {
    body: {
      rows: [
        { line: 2, ...booking() },
        { line: 3, ...booking({ booking_ref: 'R-20261210-002', guest_name: '田村 恵', guest_phone: '', valid_from: today.replace(/-/g, '/') }) },
        { line: 4, ...booking({ booking_ref: '', guest_name: '番号なし' }) },
        { line: 5, ...booking({ booking_ref: 'R-9', valid_from: addDays(today, 3), valid_until: today }) },
      ],
    },
  });
  assert.equal(status, 200);
  assert.equal(body.created, 2);
  assert.equal(body.updated, 0);
  assert.deepEqual(body.errors, [
    { row: 4, message: '予約番号を入力してください' },
    { row: 5, message: 'チェックアウトがチェックインより前です' },
  ]);
  assert.equal(body.rows.length, 2);
  assert.match(body.rows[0].url, /\/r\/[0-9a-f-]{36}$/);

  // 個人リンクを開いたお客様のページ（ホテル宿泊・チェックイン〜チェックアウト）
  const token = body.rows[0].url.split('/').pop();
  const page = await app.call('GET', `/api/public/preregistrations/${token}`);
  assert.equal(page.body.guest_type, 'hotel');
  assert.equal(page.body.valid_until, addDays(today, 2));
  assert.equal(page.body.state, 'today');
});

test('同じ予約番号をもう一度取り込むと、新規ではなく更新になる（表記が少し違っても同じ予約）', async () => {
  const { body } = await app.call('POST', '/api/preregistrations/import', {
    body: { rows: [booking({ booking_ref: 'r20261210001', guest_name: '鈴木 一郎（更新）' })] },
  });
  assert.equal(body.created, 0);
  assert.equal(body.updated, 1);
  const list = await app.call('GET', `/api/preregistrations?q=${encodeURIComponent('R-20261210')}`);
  assert.deepEqual(list.body.map((p) => p.guest_name).sort(), ['田村 恵', '鈴木 一郎（更新）'].sort());
});

test('予約番号と電話番号の下4桁が一致すれば呼び出せる。違えば 404（理由は分けない）', async () => {
  const ok = await app.call('POST', '/api/public/preregistrations/lookup', {
    body: { booking_ref: 'ｒ－２０２６１２１０－００１', phone_last4: '０００１' },
  });
  assert.equal(ok.status, 200);
  assert.match(ok.body.url, /\/r\/[0-9a-f-]{36}$/);

  const wrongPhone = await app.call('POST', '/api/public/preregistrations/lookup', {
    body: { booking_ref: 'R-20261210-001', phone_last4: '9999' },
  });
  assert.equal(wrongPhone.status, 404);
  assert.equal(wrongPhone.body.error, 'ご予約が見つかりませんでした。入力内容をご確認ください');

  // 電話番号のない予約は B では呼び出せない（A の個人リンクだけ）
  const noPhone = await app.call('POST', '/api/public/preregistrations/lookup', {
    body: { booking_ref: 'R-20261210-002', phone_last4: '0000' },
  });
  assert.equal(noPhone.status, 404);
});

test('期限切れの予約は呼び出せない', async () => {
  await app.call('POST', '/api/preregistrations/import', {
    body: { rows: [booking({ booking_ref: 'OLD-1', guest_phone: '0311112222', valid_from: addDays(today, -5), valid_until: addDays(today, -1) })] },
  });
  const res = await app.call('POST', '/api/public/preregistrations/lookup', { body: { booking_ref: 'OLD-1', phone_last4: '2222' } });
  assert.equal(res.status, 404);
});

test('取り込みの入力チェック', async () => {
  assert.equal((await app.call('POST', '/api/preregistrations/import', { body: { rows: [] } })).status, 400);
  const many = Array.from({ length: 1001 }, (_, i) => booking({ booking_ref: `M-${i}` }));
  const tooMany = await app.call('POST', '/api/preregistrations/import', { body: { rows: many } });
  assert.equal(tooMany.status, 400); // 1000件まで（100KB を超える JSON でも 413 にならない）
  assert.equal(tooMany.body.error, '一度に取り込めるのは1000件までです');
  assert.equal(normalizeRef(' r-0012 '), 'R0012');
});
