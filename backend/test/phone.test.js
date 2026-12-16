// 電話番号：保存の形式と、お引き取りでの検索
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';
import { normalizePhone, maskPhone, phoneQuery } from '../src/validate.js';

let app;
before(async () => { app = await startTestApp(); });
after(() => app.stop());

test('電話番号は全角・ハイフンつきでも数字だけにして保存する', async () => {
  const { status, body } = await app.call('POST', '/api/deposits', {
    body: { guest_name: '佐藤 次郎', guest_phone: '０９０－２２２２－５６７８', staff_id: 1, items: [{ item_type_id: 3 }] },
  });
  assert.equal(status, 201);
  assert.equal(body.deposit.guest_phone, '09022225678');
});

test('電話番号の形式が正しくなければ 400', async () => {
  const { status, body } = await app.call('POST', '/api/deposits', {
    body: { guest_name: 'A', guest_phone: 'abc', staff_id: 1, items: [{ item_type_id: 3 }] },
  });
  assert.equal(status, 400);
  assert.equal(body.error, '電話番号の形式が正しくありません');
});

test('下4桁でも、全部でも検索でき、結果の電話番号は下4桁だけ', async () => {
  const last4 = await app.call('GET', '/api/deposits?q=5678');
  assert.equal(last4.status, 200);
  const names = last4.body.map((r) => r.guest_name);
  assert.ok(names.includes('山田 太郎')); // テストデータ：09012345678
  assert.ok(names.includes('佐藤 次郎'));
  const row = last4.body.find((r) => r.guest_name === '佐藤 次郎');
  assert.equal(row.guest_phone_masked, '***-5678');
  assert.equal(row.guest_phone, undefined);

  const full = await app.call('GET', `/api/deposits?q=${encodeURIComponent('090-2222-5678')}`);
  assert.deepEqual(full.body.map((r) => r.guest_name), ['佐藤 次郎']);

  const byName = await app.call('GET', `/api/deposits?q=${encodeURIComponent('山田')}`);
  assert.deepEqual(byName.body.map((r) => r.guest_name), ['山田 太郎']);
});

test('電話番号を整える関数', () => {
  assert.equal(normalizePhone(' (03) 1234 5678 '), '0312345678');
  assert.equal(normalizePhone('+1-202-555-0123'), '+12025550123');
  assert.equal(normalizePhone('090ー1234ー5678'), '09012345678'); // 日本語入力の「ー」
  assert.equal(normalizePhone(''), null);
  assert.throws(() => normalizePhone('', { required: true }), /電話番号を入力してください/);
  assert.throws(() => normalizePhone('123'), /形式が正しくありません/);
  assert.equal(maskPhone('09012345678'), '***-5678');
  assert.equal(maskPhone(null), null);
  assert.equal(phoneQuery('５６７８'), '5678');
  assert.equal(phoneQuery('567'), null);
  assert.equal(phoneQuery('山田'), null);
});
