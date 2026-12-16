// 事前登録（プレチェックイン）：お客様のフォーム、QRのページ、カウンターでの読み取り、お引き取り
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp } from './helpers.js';
import { jstToday, addDays } from '../src/validate.js';
import { preregState } from '../src/prereg.js';

let app;
let banquet; // テスト用に作る「明日の宴会」
before(async () => {
  app = await startTestApp({ rateLimit: { limit: 1000, windowMs: 60_000 } }); // 回数制限は最後のテストで確認
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  banquet = (await app.call('POST', '/api/events', { body: { name: '伊藤家・中村家 披露宴', starts_at: tomorrow } })).body;
});
after(() => app.stop());

const guest = (extra = {}) => ({
  guest_name: '小林 愛', guest_phone: '090-5555-0001', consent: true, ...extra,
});

test('宴会のリンクから事前登録すると、事前登録QRのページの URL が返る', async () => {
  assert.match(banquet.public_token, /^[0-9a-f-]{36}$/);
  const info = await app.call('GET', `/api/public/events/${banquet.public_token}`);
  assert.equal(info.status, 200);
  assert.equal(info.body.name, '伊藤家・中村家 披露宴');
  assert.equal(info.body.open, true);

  const { status, body } = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ event_token: banquet.public_token }),
  });
  assert.equal(status, 201);
  assert.match(body.url, /\/r\/[0-9a-f-]{36}$/);

  const page = await app.call('GET', `/api/public/preregistrations/${body.prereg_token}`);
  assert.equal(page.status, 200);
  assert.equal(page.body.guest_name, '小林 愛');
  assert.equal(page.body.event_name, '伊藤家・中村家 披露宴');
  assert.equal(page.body.guest_type, 'banquet');
  assert.equal(page.body.state, 'upcoming'); // 宴会は明日
  // お客様向けには電話番号とメールアドレスを返さない
  assert.equal(page.body.guest_phone, undefined);
  assert.equal(page.body.guest_email, undefined);
});

test('受付開始（開始の72時間前）より前と、正しくないリンクでは登録できない', async () => {
  const later = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString();
  const future = (await app.call('POST', '/api/events', { body: { name: '4日後の宴会', starts_at: later } })).body;
  const early = await app.call('POST', '/api/public/preregistrations', { body: guest({ event_token: future.public_token }) });
  assert.equal(early.status, 400);
  assert.match(early.body.error, /から受け付けます/);

  const wrong = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ event_token: '00000000-0000-4000-8000-000000000000' }),
  });
  assert.equal(wrong.status, 404);
  assert.equal((await app.call('GET', '/api/public/events/abc')).status, 404);

  const ended = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ event_token: (await app.call('GET', '/api/meta')).body.events.find((e) => e.event_id === 1).public_token }),
  });
  assert.equal(ended.status, 400); // テストデータの宴会（12/5）はもう終わっている
  assert.equal(ended.body.error, 'この宴会の事前登録は終了しました');
});

test('リンクなし：ご利用日は今日〜3日後だけ。同意・電話番号は必須、見えない欄に入力があれば 400', async () => {
  const today = jstToday();
  const ok = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ guest_type: 'hotel', visit_date: addDays(today, 3) }),
  });
  assert.equal(ok.status, 201);

  for (const visit of [addDays(today, 4), addDays(today, -1)]) {
    const res = await app.call('POST', '/api/public/preregistrations', { body: guest({ guest_type: 'hotel', visit_date: visit }) });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'ご利用日は、今日から3日後までの日付を選んでください');
  }
  const noConsent = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ guest_type: 'other', visit_date: today, consent: false }),
  });
  assert.equal(noConsent.status, 400);
  const noPhone = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ guest_type: 'other', visit_date: today, guest_phone: '' }),
  });
  assert.equal(noPhone.body.error, '電話番号を入力してください');
  const bot = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ guest_type: 'other', visit_date: today, website: 'http://spam.example' }),
  });
  assert.equal(bot.status, 400);
});

test('カウンターで事前登録QRを読むとお客様情報が返り、そのお預かりは同じQRでお引き取りできる', async () => {
  const reg = await app.call('POST', '/api/public/preregistrations', {
    body: guest({ guest_name: '松本 大輔', guest_phone: '０８０-７７７７-１２３４', guest_type: 'banquet', visit_date: jstToday() }),
  });
  const passUrl = reg.body.url;

  const staff = await app.call('GET', `/api/preregistrations/${encodeURIComponent(passUrl)}`); // URL のままでよい
  assert.equal(staff.status, 200);
  assert.equal(staff.body.guest_name, '松本 大輔');
  assert.equal(staff.body.guest_phone, '08077771234');
  assert.equal(staff.body.expired, false);
  assert.equal(staff.body.active_deposits, 0);

  // まだ預けていない → お引き取りでは 404
  const none = await app.call('GET', `/api/tickets/${reg.body.prereg_token}`);
  assert.equal(none.status, 404);
  assert.equal(none.body.error, 'お預かり中のお荷物がありません');

  const dep = await app.call('POST', '/api/deposits', {
    body: {
      guest_name: staff.body.guest_name, guest_phone: staff.body.guest_phone, staff_id: 1,
      preregistration_id: staff.body.prereg_id, items: [{ item_type_id: 4 }],
    },
  });
  assert.equal(dep.status, 201);

  const pickup = await app.call('GET', `/api/tickets/${encodeURIComponent(passUrl)}`);
  assert.equal(pickup.status, 200);
  assert.equal(pickup.body.deposit_id, dep.body.deposit.deposit_id);

  const page = await app.call('GET', `/api/public/preregistrations/${reg.body.prereg_token}`);
  assert.equal(page.body.state, 'stored');
  assert.equal(page.body.stored_count, 1);

  // 2件目を預けると、どちらか分からないので 409
  await app.call('POST', '/api/deposits', {
    body: { guest_name: '松本 大輔', staff_id: 1, preregistration_id: staff.body.prereg_id, items: [{ item_type_id: 3 }] },
  });
  const two = await app.call('GET', `/api/tickets/${reg.body.prereg_token}`);
  assert.equal(two.status, 409);
});

test('存在しない事前登録ではお預かりできない', async () => {
  const res = await app.call('POST', '/api/deposits', {
    body: { guest_name: 'A', staff_id: 1, preregistration_id: 99999, items: [{ item_type_id: 3 }] },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, '事前登録が見つかりません');
});

test('スタッフの一覧：宴会ごと・名前・電話番号の下4桁で探せ、電話番号は下4桁だけ', async () => {
  const byEvent = await app.call('GET', `/api/preregistrations?event_id=${banquet.event_id}`);
  assert.deepEqual(byEvent.body.map((p) => p.guest_name), ['小林 愛']);
  assert.equal(byEvent.body[0].guest_phone_masked, '***-0001');
  assert.equal(byEvent.body[0].guest_phone, undefined);

  const today = await app.call('GET', `/api/preregistrations?q=1234`);
  assert.deepEqual(today.body.map((p) => p.guest_name), ['松本 大輔']);
  const seed = await app.call('GET', `/api/preregistrations?q=${encodeURIComponent('高橋')}`);
  assert.equal(seed.body.length, 1); // テストデータ（今日の前後1日が有効）
});

test('お客様のページの状態', () => {
  const base = { status: 'active', valid_from: '2026-12-10', valid_until: '2026-12-12', stored_count: 0, deposit_count: 0 };
  assert.equal(preregState(base, '2026-12-09'), 'upcoming');
  assert.equal(preregState(base, '2026-12-11'), 'today');
  assert.equal(preregState(base, '2026-12-13'), 'expired');
  assert.equal(preregState({ ...base, stored_count: 1, deposit_count: 1 }, '2026-12-11'), 'stored');
  assert.equal(preregState({ ...base, deposit_count: 1 }, '2026-12-11'), 'returned');
  assert.equal(preregState({ ...base, status: 'cancelled' }, '2026-12-11'), 'cancelled');
});

test('同じIPから何度も送信すると 429', async () => {
  const small = await startTestApp({ rateLimit: { limit: 2, windowMs: 60_000 } });
  try {
    const send = () => small.call('POST', '/api/public/preregistrations', { body: guest({ guest_type: 'other', visit_date: jstToday() }) });
    assert.equal((await send()).status, 201);
    assert.equal((await send()).status, 201);
    const third = await send();
    assert.equal(third.status, 429);
    assert.equal(third.body.error, 'しばらくしてからもう一度お試しください');
  } finally {
    await small.stop();
  }
});

test('お客様向けのページはパスコードなしで開ける', async () => {
  const s = await startTestApp({ passcode: 'secret-123' });
  try {
    assert.equal((await fetch(`${s.base}/pre`)).status, 200);
    assert.equal((await fetch(`${s.base}/r/00000000-0000-4000-8000-000000000000`)).status, 200);
    assert.equal((await fetch(`${s.base}/prereg.html`)).status, 401);
    assert.equal((await fetch(`${s.base}/api/preregistrations`)).status, 401);
  } finally {
    await s.stop();
  }
});

test('独自ドメイン（PUBLIC_URL）があれば、お客様に渡すリンクはそのドメインになる', async () => {
  const s = await startTestApp({ publicUrl: 'https://cloak.example.jp/' });
  try {
    assert.equal((await s.call('GET', '/api/meta')).body.publicUrl, 'https://cloak.example.jp');
    const reg = await s.call('POST', '/api/public/preregistrations', { body: guest({ guest_type: 'other', visit_date: jstToday() }) });
    assert.match(reg.body.url, /^https:\/\/cloak\.example\.jp\/r\/[0-9a-f-]{36}$/);
  } finally {
    await s.stop();
  }
});

test('メールアドレスがあれば、事前登録の確認メール（QRのページのリンク）を送る', async () => {
  const sent = [];
  const mailer = { enabled: true, async sendTicket() {}, async sendPrereg(mail) { sent.push(mail); } };
  const s = await startTestApp({ mailer, publicUrl: 'https://cloak.example.jp' });
  try {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const ev = (await s.call('POST', '/api/events', { body: { name: '森家 披露宴', starts_at: tomorrow } })).body;
    const withMail = await s.call('POST', '/api/public/preregistrations', {
      body: guest({ event_token: ev.public_token, guest_email: 'ai@example.com' }),
    });
    assert.equal(withMail.status, 201);
    assert.deepEqual(withMail.body.mail, { sent: true });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'ai@example.com');
    assert.equal(sent[0].eventName, '森家 披露宴');
    assert.equal(sent[0].passUrl, withMail.body.url);
    assert.match(sent[0].dateText, /^\d{1,2}月\d{1,2}日$/);

    const noMail = await s.call('POST', '/api/public/preregistrations', { body: guest({ event_token: ev.public_token }) });
    assert.equal(noMail.body.mail.sent, false);
    assert.equal(sent.length, 1);

    // 送信に失敗しても登録は成功する
    mailer.sendPrereg = async () => { throw new Error('SMTP down'); };
    const failed = await s.call('POST', '/api/public/preregistrations', {
      body: guest({ event_token: ev.public_token, guest_email: 'ai@example.com' }),
    });
    assert.equal(failed.status, 201);
    assert.deepEqual(failed.body.mail, { sent: false, reason: 'メール送信に失敗しました' });
  } finally {
    await s.stop();
  }
});
