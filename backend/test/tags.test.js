// 事前に印刷したタグ（使い捨てのシール）：荷物に貼って読み取ると、その荷物のタグになる
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startTestApp } from './helpers.js';

let app;
let deposit;
before(async () => {
  app = await startTestApp();
  deposit = (await app.call('POST', '/api/deposits', {
    body: { guest_name: '青木 翔', staff_id: 1, items: [{ item_type_id: 1 }, { item_type_id: 3 }] },
  })).body.deposit;
});
after(() => app.stop());

test('シールを読み取ると荷物のタグになり、お引き取りの照合に使える', async () => {
  const sticker = crypto.randomUUID();
  const item = deposit.items[0];
  const res = await app.call('POST', `/api/items/${item.item_id}/tag`, { body: { tag: sticker.toUpperCase() } });
  assert.equal(res.status, 200);
  assert.equal(res.body.tag_token, sticker);

  // 同じシールをもう一度読んでも OK（読み直し）
  assert.equal((await app.call('POST', `/api/items/${item.item_id}/tag`, { body: { tag: sticker } })).status, 200);

  const verify = await app.call('POST', `/api/tickets/${deposit.ticket_token}/verify`, { body: { tag: sticker, staff_id: 1 } });
  assert.equal(verify.body.match, true);
  assert.equal(verify.body.item_id, item.item_id);
});

test('使ったシールは別の荷物には使えない（使い捨て）', async () => {
  const sticker = crypto.randomUUID();
  await app.call('POST', `/api/items/${deposit.items[0].item_id}/tag`, { body: { tag: sticker } });
  const again = await app.call('POST', `/api/items/${deposit.items[1].item_id}/tag`, { body: { tag: sticker } });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /すでに別の荷物に使われています/);
});

test('お客様の引換券の QR を間違えて読み取ったら 400', async () => {
  const res = await app.call('POST', `/api/items/${deposit.items[1].item_id}/tag`, { body: { tag: deposit.ticket_url } });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'これはお客様のQRです。荷物に貼ったタグ（シール）を読み取ってください');
});

test('QR でないもの・存在しない荷物・お渡し済みの荷物', async () => {
  assert.equal((await app.call('POST', `/api/items/${deposit.items[1].item_id}/tag`, { body: { tag: 'abc' } })).status, 400);
  assert.equal((await app.call('POST', '/api/items/99999/tag', { body: { tag: crypto.randomUUID() } })).status, 404);

  const item = deposit.items[1];
  await app.call('POST', `/api/tickets/${deposit.ticket_token}/items/${item.item_id}/return`, { body: { staff_id: 1, method: 'photo' } });
  const returned = await app.call('POST', `/api/items/${item.item_id}/tag`, { body: { tag: crypto.randomUUID() } });
  assert.equal(returned.status, 409);
});
