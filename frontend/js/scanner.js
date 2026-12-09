// カメラで QR コードを読み取る（ハンドスキャナーの代わり）。スマホ・ノートPCのカメラで使える。
//
// 読み取りの仕組み：
//   - ブラウザ標準の BarcodeDetector が使える場合（Android や Mac の Chrome など）はそれを使う
//   - 使えない場合（Windows の Chrome など）は jsQR ライブラリを CDN から読み込む（初回のみ・約130KB）
// カメラは https のページか localhost でのみ使える（ブラウザの決まり）。
//
// 使い方：
//   const code = await openScanner({ title: '引換券を読み取る' });      // 1回読み取ったら閉じる（null = 中止）
//   await openScanner({ title: '...', continuous: true, onCode: async (code) => { ...; return 'close'; } });
import { esc } from './common.js';

const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js';
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const SCAN_INTERVAL_MS = 200; // 1秒に約5回読み取る
const SAME_CODE_WAIT_MS = 2500; // 同じ QR を続けて読んだときは無視する時間
const MAX_FRAME = 720; // 読み取り用に縮小する最大サイズ（速さのため）

// ---------- QR の読み取り（画像 → 文字列） ----------

let jsqrPromise;
function loadJsQR() {
  jsqrPromise ??= new Promise((resolve, reject) => {
    if (window.jsQR) return resolve(window.jsQR);
    const script = document.createElement('script');
    script.src = JSQR_URL;
    script.async = true;
    script.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error('jsQR を読み込めませんでした')));
    script.onerror = () => {
      jsqrPromise = null;
      reject(new Error('QR 読み取りの部品を読み込めませんでした。ネットワークを確認してください。'));
    };
    document.head.append(script);
  });
  return jsqrPromise;
}

// canvas に描いた画像から QR の中身を返す関数を作る（読めなければ null）
export async function createDecoder() {
  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const decode = async (canvas) => (await detector.detect(canvas))[0]?.rawValue ?? null;
        decode.engine = 'BarcodeDetector';
        return decode;
      }
    } catch {
      // 使えなければ jsQR にする
    }
  }
  const jsQR = await loadJsQR();
  const decode = async (canvas) => {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(data, width, height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
  };
  decode.engine = 'jsQR';
  return decode;
}

// 映像や画像の1コマを、読み取り用の canvas に縮小して描く
export function drawFrame(source, canvas) {
  const w = source.videoWidth || source.naturalWidth || source.width;
  const h = source.videoHeight || source.naturalHeight || source.height;
  if (!w || !h) return false;
  const scale = Math.min(1, MAX_FRAME / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; // 透明な画像（SVG など）でも読めるように白で塗る
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return true;
}

// ---------- カメラ ----------

function cameraErrorMessage(err) {
  if (!window.isSecureContext) return 'カメラは https のページ（または localhost）でのみ使えます。';
  switch (err?.name) {
    case 'NotAllowedError':
      return 'カメラの使用が許可されていません。ブラウザのアドレスバーの設定からカメラを許可してください。';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'カメラが見つかりません。';
    case 'NotReadableError':
      return 'カメラを使用できません。他のアプリがカメラを使っていないか確認してください。';
    default:
      return 'カメラを起動できませんでした。';
  }
}

async function startCamera(deviceId) {
  // 開発用：window.__CLOAK_TEST_STREAM__ に映像を入れると、カメラの代わりに使う（自動テスト用）
  if (window.__CLOAK_TEST_STREAM__) return window.__CLOAK_TEST_STREAM__;
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NotSupported' });
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: deviceId
      ? { deviceId: { exact: deviceId } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, // スマホは背面カメラ
  });
}

async function listCameras() {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch {
    return [];
  }
}

// ---------- 画面（全画面のオーバーレイ） ----------

export function openScanner({ title = 'QRコードを読み取る', hint = 'QRコードを枠の中に写してください', continuous = false, onCode } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'scanner';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', title);
    overlay.innerHTML = `
      <div class="scanner-head">
        <strong>${esc(title)}</strong>
        <button type="button" class="btn" data-action="close">閉じる</button>
      </div>
      <div class="scanner-view">
        <video playsinline muted autoplay></video>
        <div class="scanner-frame" aria-hidden="true"></div>
      </div>
      <p class="scanner-msg" aria-live="polite">${esc('カメラを起動しています…')}</p>
      <div class="scanner-actions">
        <button type="button" class="btn" data-action="switch" hidden>🔄 カメラを切り替える</button>
      </div>`;
    document.body.append(overlay);

    const video = overlay.querySelector('video');
    const msg = overlay.querySelector('.scanner-msg');
    const switchBtn = overlay.querySelector('[data-action="switch"]');
    const canvas = document.createElement('canvas');
    const lastFocus = document.activeElement;
    let stream = null;
    let timer = null;
    let closed = false;
    let busy = false;
    let last = { code: null, at: 0 };
    let cameras = [];
    let cameraIndex = 0;

    const setMessage = (text, kind = '') => {
      msg.textContent = text;
      msg.className = `scanner-msg ${kind}`;
    };

    const stopStream = () => {
      clearInterval(timer);
      if (stream && stream !== window.__CLOAK_TEST_STREAM__) stream.getTracks().forEach((t) => t.stop());
      stream = null;
    };

    const close = (result = null) => {
      if (closed) return;
      closed = true;
      stopStream();
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      lastFocus?.focus?.();
      resolve(result);
    };

    const onKey = (e) => {
      if (e.key === 'Escape' && !document.querySelector('.big-alert:not([hidden])')) {
        e.preventDefault();
        close(null);
      }
    };
    document.addEventListener('keydown', onKey, true);

    overlay.addEventListener('click', async (e) => {
      const action = e.target.closest('button[data-action]')?.dataset.action;
      if (action === 'close') close(null);
      if (action === 'switch' && cameras.length > 1) {
        cameraIndex = (cameraIndex + 1) % cameras.length;
        await run(cameras[cameraIndex].deviceId);
      }
    });

    async function handle(code) {
      if (!UUID_RE.test(code)) {
        setMessage('このQRコードはシステムのものではありません', 'ng');
        return;
      }
      if (!continuous) return close(code);
      busy = true;
      try {
        const result = await onCode?.(code);
        if (result === 'close') close(code);
        else setMessage('続けて読み取れます。終わったら「閉じる」を押してください。');
      } finally {
        busy = false;
      }
    }

    async function run(deviceId) {
      stopStream();
      try {
        stream = await startCamera(deviceId);
      } catch (err) {
        setMessage(cameraErrorMessage(err), 'ng');
        return;
      }
      if (closed) return stopStream();
      video.srcObject = stream;
      await video.play().catch(() => {});

      let decode;
      try {
        decode = await createDecoder();
      } catch (err) {
        setMessage(err.message, 'ng');
        return;
      }
      setMessage(hint);

      if (!cameras.length) {
        cameras = await listCameras();
        switchBtn.hidden = cameras.length < 2;
      }

      timer = setInterval(async () => {
        // 警告が出ている間は読み取らない。その間も「同じQRを見続けている」扱いにして、
        // 警告を閉じた直後に同じ荷物で再び警告が出ないようにする
        if (document.querySelector('.big-alert:not([hidden])')) {
          last.at = Date.now();
          return;
        }
        if (busy || closed) return;
        if (!drawFrame(video, canvas)) return;
        busy = true;
        let code = null;
        try {
          code = await decode(canvas);
        } catch {
          code = null;
        } finally {
          busy = false;
        }
        if (!code) return;
        const now = Date.now();
        // 同じQRが写り続けている間は1回だけ処理する（写らなくなってから一定時間たてば、また読める）
        if (code === last.code && now - last.at < SAME_CODE_WAIT_MS) {
          last.at = now;
          return;
        }
        last = { code, at: now };
        await handle(code);
      }, SCAN_INTERVAL_MS);
    }

    run();
  });
}
