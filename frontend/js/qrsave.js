// QRコードを PNG 画像にして保存する（お客様の事前登録QR、招待状用の宴会のQR）。
// スマホで共有メニュー（「画像を保存」など）が使えればそれを開き、使えなければファイルとしてダウンロードする。
import { qrUrl } from './common.js';

// QR の下に短い文字（例：お名前）を入れた PNG を作る
export async function qrPng(data, { caption = '', size = 600 } = {}) {
  const svg = await (await fetch(qrUrl(data))).text();
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('QRコードの画像を作れませんでした'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
  const pad = Math.round(size * 0.08);
  const textHeight = caption ? Math.round(size * 0.12) : 0;
  const canvas = document.createElement('canvas');
  canvas.width = size + pad * 2;
  canvas.height = size + pad * 2 + textHeight;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = false; // QR の境目をくっきりさせる
  ctx.drawImage(img, pad, pad, size, size);
  if (caption) {
    ctx.fillStyle = '#1b2333';
    ctx.font = `${Math.round(size * 0.055)}px "Noto Sans JP", "Yu Gothic UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(caption, canvas.width / 2, size + pad * 1.5 + textHeight / 2, size);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

// 保存する。共有メニューを開いたら 'shared'、ダウンロードしたら 'downloaded'、キャンセルなら 'cancelled'
export async function saveQr(data, { filename = 'qr.png', caption = '' } = {}) {
  const blob = await qrPng(data, { caption });
  const file = new File([blob], filename, { type: 'image/png' });
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: caption || 'QRコード' });
      return 'shared';
    } catch (err) {
      if (err.name === 'AbortError') return 'cancelled';
      // 共有できなければダウンロードに切り替える
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return 'downloaded';
}
