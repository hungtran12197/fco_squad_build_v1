// Mã chia sẻ đội: JSON rút gọn → deflate-raw → base64url.
// Mã là dữ liệu không tin cậy: giới hạn độ dài, kiểm kiểu từng trường, chỉ giữ trường đã biết.
import { emptySlot, BENCH_SIZE } from './store.js';
import { MAX_LEVEL } from './rules.js';

export const SHARE_VERSION = 1;
export const SHARE_HASH = '#doi=';
export const MAX_CODE = 40000; // ký tự của mã
export const MAX_JSON = 300000; // byte sau giải nén
const MAX_CLUBS = 80;
const POS_KEY = /^[a-z]{2,4}$/i;
const URL_RE = /^https?:\/\/[^\s"'<>]+$/;

const bad = (what) => new Error(`Mã đội không hợp lệ (${what}).`);

/* ---------- đóng gói (dữ liệu của chính app, chuẩn hoá cho gọn) ---------- */
const whole = (v, lo, hi, d = lo) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(Number(v)) ? Number(v) : d)));
// posOvrs có thể là số đã mã hoá rất lớn (xem baseOvrAt), không phải chỉ số OVR
const okMapValue = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= Number.MAX_SAFE_INTEGER;
const optInt = (v) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const str = (v, max) => String(v ?? '').slice(0, max);
const url = (v) => (typeof v === 'string' && v.length <= 500 && URL_RE.test(v) ? v : null);
const numMap = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => POS_KEY.test(k) && okMapValue(v)));
const badge = (b) => (b?.name ? { id: optInt(b.id), name: str(b.name, 80), thumb: url(b.thumb) } : null);

function packSlot(s) {
  const p = s?.player;
  if (!p) return null;
  return {
    p: {
      id: whole(p.id, 0, Number.MAX_SAFE_INTEGER), spid: optInt(p.spid), name: str(p.name ?? p.short, 80), short: str(p.short ?? p.name, 80),
      thumb: url(p.thumb), class_id: whole(p.class_id, 0, Number.MAX_SAFE_INTEGER), position: numMap(p.position), pay: whole(p.pay, 0, 999), ovr: whole(p.ovr, 0, 999),
      profile_id: optInt(p.profile_id),
    },
    lv: whole(s.lv, 1, MAX_LEVEL),
    c: whole(s.coach || 5, 1, 5),
    g: s.extraGoldTrait ? str(s.extraGoldTrait, 80) : null,
    o: s.posOvrs ? numMap(s.posOvrs) : null,
    cl: (s.clubs ?? []).map(badge).filter(Boolean).slice(0, MAX_CLUBS),
    na: badge(s.nation),
  };
}

export const packSquad = (squad) => ({
  v: SHARE_VERSION,
  n: str(squad.name, 40),
  f: squad.formation,
  s: squad.slots.map(packSlot),
  b: Array.from({ length: BENCH_SIZE }, (_, i) => packSlot(squad.bench?.[i])),
});

/* ---------- đọc lại (không tin cậy) ---------- */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function check(ok, what) { if (!ok) throw bad(what); }
const int = (v, lo, hi, what) => { check(Number.isSafeInteger(v) && v >= lo && v <= hi, what); return v; };
const text = (v, max, what) => { check(typeof v === 'string' && v.length <= max, what); return v; };
const nullable = (v, read) => (v === null || v === undefined ? null : read(v));
const readUrl = (v) => { check(typeof v === 'string' && v.length <= 500 && URL_RE.test(v), 'địa chỉ ảnh'); return v; };
const readId = (v) => int(v, 1, Number.MAX_SAFE_INTEGER, 'mã số');

function readMap(v, what) {
  check(isObj(v), what);
  const entries = Object.entries(v);
  check(entries.length <= 40, what);
  for (const [k, n] of entries) check(POS_KEY.test(k) && okMapValue(n), what);
  return Object.fromEntries(entries);
}
function readBadge(v) {
  check(isObj(v), 'team color');
  return { id: nullable(v.id, readId), name: text(v.name, 80, 'tên team color'), thumb: nullable(v.thumb, readUrl) };
}

function readSlot(v) {
  if (v === null) return emptySlot();
  check(isObj(v) && isObj(v.p), 'ô cầu thủ');
  const p = v.p;
  check(Array.isArray(v.cl) && v.cl.length <= MAX_CLUBS, 'danh sách CLB');
  return {
    ...emptySlot(),
    player: {
      id: int(p.id, 1, Number.MAX_SAFE_INTEGER, 'mã cầu thủ'),
      spid: nullable(p.spid, readId),
      name: text(p.name, 80, 'tên cầu thủ'),
      short: text(p.short, 80, 'tên cầu thủ'),
      thumb: nullable(p.thumb, readUrl),
      class_id: int(p.class_id, 0, Number.MAX_SAFE_INTEGER, 'mùa thẻ'),
      position: readMap(p.position, 'vị trí'),
      pay: int(p.pay, 0, 999, 'lương'),
      ovr: int(p.ovr, 0, 999, 'OVR'),
      profile_id: nullable(p.profile_id, readId),
    },
    lv: int(v.lv, 1, MAX_LEVEL, 'cấp thẻ'),
    coach: int(v.c, 1, 5, 'cấp HLV'),
    extraGoldTrait: nullable(v.g, (g) => text(g, 80, 'chỉ số ẩn')),
    posOvrs: nullable(v.o, (o) => readMap(o, 'OVR vị trí')),
    clubs: v.cl.map(readBadge),
    nation: nullable(v.na, readBadge),
  };
}

export function unpackSquad(raw, formationKeys) {
  check(isObj(raw), 'định dạng');
  if (raw.v !== SHARE_VERSION) throw new Error('Mã đội thuộc phiên bản khác, app này không đọc được.');
  check(typeof raw.f === 'string' && formationKeys.includes(raw.f), 'sơ đồ');
  check(Array.isArray(raw.s) && raw.s.length === 11, 'đội hình đá chính');
  check(Array.isArray(raw.b) && raw.b.length === BENCH_SIZE, 'dự bị');
  return {
    name: text(raw.n, 40, 'tên đội') || 'Đội được chia sẻ',
    formation: raw.f,
    slots: raw.s.map(readSlot),
    bench: raw.b.map(readSlot),
  };
}

// nhận cả mã trần lẫn nguyên đường link; ứng dụng chat hay chèn xuống dòng
export function extractCode(input) {
  let s = String(input ?? '').trim();
  const at = s.indexOf(SHARE_HASH);
  if (at >= 0) s = s.slice(at + SHARE_HASH.length);
  s = s.replace(/\s+/g, '');
  if (!s) throw new Error('Chưa dán mã đội.');
  if (s.length > MAX_CODE) throw bad('quá dài');
  check(/^[A-Za-z0-9_-]+$/.test(s), 'có ký tự lạ');
  return s;
}

/* ---------- nén (chỉ chạy trên trình duyệt) ---------- */
function needStreams() {
  if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') {
    throw new Error('Trình duyệt này quá cũ, không tạo/đọc được mã đội.');
  }
}
async function pipe(bytes, transform, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel().catch(() => {}); throw bad('quá lớn'); }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

export async function encodeSquad(squad) {
  needStreams();
  const packed = JSON.stringify(packSquad(squad));
  unpackSquad(JSON.parse(packed), [squad.formation]); // lỗi thì báo ngay lúc xuất, đừng để người nhận mới thấy
  const json = new TextEncoder().encode(packed);
  const out = await pipe(json, new CompressionStream('deflate-raw'), MAX_JSON);
  let bin = '';
  for (const b of out) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeSquad(input, formationKeys) {
  const code = extractCode(input);
  needStreams();
  let raw;
  try {
    const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const json = await pipe(bytes, new DecompressionStream('deflate-raw'), MAX_JSON);
    raw = JSON.parse(new TextDecoder().decode(json));
  } catch {
    throw bad('bị cắt thiếu hoặc hỏng');
  }
  return unpackSquad(raw, formationKeys);
}
