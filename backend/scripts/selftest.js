// 本番環境の接続確認（VM 上で実行する）。DB と写真の保存先に、アプリと同じ設定で実際に接続してみる。
//   make vm-selftest
// 何も変更しない（写真の確認用ファイルは書き込んだ後に削除する）。
import { createDb } from '../src/db.js';
import { createPhotoStore } from '../src/storage.js';

const db = await createDb({ local: false });
const versions = (await db.query('SELECT version FROM schema_migrations ORDER BY version')).map((r) => r.version);
const [{ n }] = await db.query('SELECT COUNT(*)::int AS n FROM locations');
console.log(`DB OK：接続先 ${process.env.DB_HOST}、ユーザー ${process.env.DB_USER}、棚 ${n} 件、マイグレーション ${versions.join(', ')}`);

const photos = await createPhotoStore({});
const storagePath = await photos.save(0, Buffer.from('selftest'), 'image/png');
const data = await photos.read(storagePath);
if (data?.toString() !== 'selftest') throw new Error('写真の保存先：書き込んだ内容を読み込めません');
const { Storage } = await import('@google-cloud/storage');
await new Storage().bucket(process.env.PHOTO_BUCKET).file(storagePath.replace(`gs://${process.env.PHOTO_BUCKET}/`, '')).delete();
console.log(`写真の保存先 OK：${process.env.PHOTO_BUCKET} に書き込み・読み込み・削除できました`);

await db.close();
