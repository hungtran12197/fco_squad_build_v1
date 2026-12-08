import { packSquad, unpackSquad, extractCode, MAX_CODE } from '../public/js/share.js';
import { emptySlot, BENCH_SIZE } from '../public/js/store.js';
import { summarize } from '../public/js/rules.js';
let failed = 0;
const print = (...a) => console.log(...a);
const eq = (got, want, name) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; print(`FAIL ${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`); }
};
const throws = (fn, name) => {
  try { fn(); failed++; print(`FAIL ${name}: không báo lỗi`); } catch { /* đúng */ }
};

const filled = (id) => ({ ...emptySlot(), lv: 8, coach: 4, extraGoldTrait: 'Sút xa',
  player: { id, spid: null, name: 'Tên dài', short: 'T. Dài', thumb: 'https://fo4s.net/p.png?t=1', class_id: 12, position: { st: 100 }, pay: 20, ovr: 100, profile_id: 3 },
  posOvrs: { st: 100, cf: 99 }, clubs: [{ id: 1, name: 'CLB A', thumb: null }], nation: { id: 2, name: 'QG B', thumb: 'https://fo4s.net/n.png' },
  price: { grade: 8, value: 100 }, traits: [{ name: 'x' }], specs: { height: 180 } });
const squad = { id: 'x', name: 'Đội thử', formation: '4-2-3-1',
  slots: Array.from({ length: 11 }, (_, i) => (i < 4 ? filled(i + 1) : emptySlot())),
  bench: Array.from({ length: BENCH_SIZE }, (_, i) => (i === 2 ? filled(50) : emptySlot())) };
const keys = ['4-2-3-1', '4-4-2'];
const wire = () => JSON.parse(JSON.stringify(packSquad(squad)));
const back = unpackSquad(wire(), keys);

eq([back.name, back.formation, back.slots.length, back.bench.length], ['Đội thử', '4-2-3-1', 11, BENCH_SIZE], 'khung đội');
eq(back.slots[0].player, squad.slots[0].player, 'cầu thủ giữ nguyên');
eq([back.slots[0].price, back.slots[0].traits, back.slots[0].specs], [null, null, null], 'bỏ giá/chỉ số/thể hình');
eq(back.bench[2].player.id, 50, 'dự bị đúng ô');
const pos = (s) => s.map((x) => ({ ...x, pos: 'ST' }));
const pick = (x) => [x.avg, x.salary, x.active.map((c) => `${c.kind}|${c.name}|${c.count}|${c.bonus}`)];
eq(pick(summarize(pos(back.slots), () => 'Mùa')), pick(summarize(pos(squad.slots), () => 'Mùa')), 'OVR, lương, team color giống hệt');

// dữ liệu app cũ / auto build thiếu trường vẫn đóng gói ra mã đọc được
const rough = { name: 'r', formation: '4-4-2', bench: undefined, slots: [{ ...emptySlot(), player: { id: 9, name: 'A', thumb: undefined, position: { st: undefined } } }, ...Array.from({ length: 10 }, emptySlot)] };
eq(unpackSquad(JSON.parse(JSON.stringify(packSquad(rough))), keys).slots[0].player.short, 'A', 'trường thiếu được chuẩn hoá');

const odd = { name: 'o', formation: '4-4-2', slots: [{ ...filled(1), lv: undefined, coach: 0, posOvrs: { st: 123456789, cf: -1 } }, ...Array.from({ length: 10 }, emptySlot)] };
odd.slots[0].player = { ...odd.slots[0].player, pay: 10.5, ovr: 1200 };
const o = unpackSquad(JSON.parse(JSON.stringify(packSquad(odd))), keys).slots[0];
eq([o.lv, o.coach, o.player.pay, o.player.ovr, o.posOvrs], [1, 5, 11, 999, { st: 123456789 }], 'xuất ra thì nhập lại được');

const mutate = (fn) => { const w = wire(); fn(w); return w; };
const cases = {
  'phiên bản': (w) => { w.v = 2; },
  'sơ đồ lạ': (w) => { w.f = '9-9-9'; },
  'thiếu ô': (w) => { w.s.pop(); },
  'thừa dự bị': (w) => { w.b.push(null); },
  'lv 14': (w) => { w.s[0].lv = 14; },
  'lv 0': (w) => { w.s[0].lv = 0; },
  'lv chuỗi': (w) => { w.s[0].lv = '8'; },
  'coach 6': (w) => { w.s[0].c = 6; },
  'id chuỗi': (w) => { w.s[0].p.id = '1'; },
  'ảnh javascript:': (w) => { w.s[0].p.thumb = 'javascript:alert(1)'; },
  'tên quá dài': (w) => { w.s[0].p.name = 'a'.repeat(81); },
  'khoá vị trí lạ': (w) => { w.s[0].o = JSON.parse('{"__proto__":1}'); },
  'giá trị vị trí lạ': (w) => { w.s[0].p.position = { st: 'x' }; },
  'clubs không phải mảng': (w) => { w.s[0].cl = {}; },
  'quá nhiều CLB': (w) => { w.s[0].cl = Array.from({ length: 81 }, () => ({ name: 'a' })); },
  'nation sai kiểu': (w) => { w.s[0].na = 'VN'; },
  'tên đội sai kiểu': (w) => { w.n = {}; },
};
for (const [name, fn] of Object.entries(cases)) throws(() => unpackSquad(mutate(fn), keys), name);
for (const raw of [null, 1, 'x', []]) throws(() => unpackSquad(raw, keys), `gốc ${JSON.stringify(raw)}`);

const extra = unpackSquad(mutate((w) => { w.s[0].hack = 1; w.s[0].p.hack = 1; w.s[0].cl[0].hack = 1; w.hack = 1; }), keys);
eq(JSON.stringify(extra).includes('hack'), false, 'chỉ giữ trường đã biết');

eq(extractCode('  http://127.0.0.1:8765/#doi=ab_c-\n12 '), 'ab_c-12', 'lấy mã từ link');
throws(() => extractCode(''), 'mã rỗng');
throws(() => extractCode('abc$'), 'ký tự lạ');
throws(() => extractCode('a'.repeat(MAX_CODE + 1)), 'mã quá dài');
print(failed ? `${failed} lỗi` : 'OK: share đạt');
if (failed) process.exitCode = 1;
