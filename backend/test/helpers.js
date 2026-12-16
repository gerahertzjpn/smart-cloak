// テスト用の共通処理：メモリ上の PGlite でアプリを起動し、API を呼び出す。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDb } from '../src/db.js';
import { createPhotoStore } from '../src/storage.js';
import { createApp } from '../src/server.js';

const noMail = { enabled: false, async sendTicket() {} };

// アプリを起動する。戻り値の call(method, url, { body, headers }) で API を呼ぶ。終わったら stop()。
export async function startTestApp(options = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloak-test-'));
  const db = await createDb({ local: true }); // メモリ上。マイグレーション＋テストデータ入り
  const app = createApp({ db, photos: await createPhotoStore({ localDir: tmpDir }), mailer: noMail, passcode: '', ...options });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://localhost:${server.address().port}`;

  async function call(method, url, { body, headers = {} } = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text() };
  }

  async function stop() {
    server.close();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { db, base, call, stop };
}
