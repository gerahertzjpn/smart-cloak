// 回数制限（いたずら対策）。同じキー（例：IPアドレス）から、windowMs の間に limit 回までを許可する。
// メモリ上で数える簡単なもの。サーバーを再起動すると数え直しになるが、それでよい。
export function createRateLimiter({ limit = 10, windowMs = 10 * 60 * 1000 } = {}) {
  const hits = new Map(); // key → 許可した時刻の配列

  // 許可するなら true、上限を超えていたら false
  return function allow(key, now = Date.now()) {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10000) {
      // 古いキーを掃除する（メモリを使いすぎないように）
      for (const [k, times] of hits) if (!times.some((t) => now - t < windowMs)) hits.delete(k);
    }
    return true;
  };
}
