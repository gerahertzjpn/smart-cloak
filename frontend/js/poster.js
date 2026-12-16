// 事前登録のポスター（A4 縦）。?event=<宴会の番号> なら宴会のポスター、なければホテル共通のポスター。
import { api, qrUrl, fmtTime } from './common.js';

const $ = (id) => document.getElementById(id);
const eventId = new URLSearchParams(location.search).get('event');

const meta = await api('/meta');
const origin = meta.publicUrl || location.origin; // ポスターの QR は独自ドメインにする
let url = `${origin}/pre`;
if (eventId) {
  const event = meta.events.find((e) => String(e.event_id) === eventId);
  if (event) {
    url = `${origin}/pre?e=${event.public_token}`;
    $('event-name').hidden = false;
    $('event-name').textContent = event.name;
    $('event-time').hidden = false;
    $('event-time').textContent = [fmtTime(event.starts_at), event.venue].filter(Boolean).join('　');
    document.title = `事前登録のポスター（${event.name}）｜LUGGAGE CLOAK`;
  }
}
$('qr').src = qrUrl(url);
$('url').textContent = url;
$('print-btn').addEventListener('click', () => window.print());
