import { createHistory, carryOver, needsDetail } from '../public/js/history.js';
let failed = 0;
const print = (...a) => console.log(...a);
const eq = (got, want, name) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; print(`FAIL ${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`); }
};

const h = createHistory(3);
const data = { n: 0 };
eq(h.pop(), null, 'rỗng');
eq(h.record(data, () => {}), false, 'thao tác không đổi gì');
eq(h.size, 0, 'không ghi bước thừa');
for (let i = 1; i <= 5; i++) h.record(data, () => { data.n = i; });
eq(h.size, 3, 'giới hạn số bước');
eq([h.pop().n, h.pop().n, h.pop().n, h.pop()], [4, 3, 2, null], 'lùi đúng thứ tự');
eq(createHistory().record({ a: 1 }, () => {}), false, 'giới hạn mặc định');

const empty = () => ({ player: null, clubs: [], lv: 1 });
const slot = (over = {}) => ({ player: { id: 7 }, posOvrs: null, clubs: [], nation: null, traits: null, specs: null, lv: 1, price: null, ...over });
const squad = (id, name, first) => ({ id, name, slots: [first, ...Array.from({ length: 10 }, empty)], bench: [empty()] });
const before = { current: 'a', squads: [squad('a', 'Cũ', slot()), squad('gone', 'Đã xoá', empty())] };
const now = { current: 'a', squads: [squad('a', 'Mới đổi tên', slot({ lv: 5, posOvrs: { st: 90 }, clubs: [{ name: 'X' }], nation: { name: 'Y' }, price: { grade: 1, value: 9 } }))] };
const out = carryOver(before, now);
const s = out.squads[0].slots[0];
eq(s.lv, 1, 'lựa chọn của người dùng được trả lại');
eq([s.posOvrs, s.clubs, s.nation, s.price], [{ st: 90 }, [{ name: 'X' }], { name: 'Y' }, { grade: 1, value: 9 }], 'giữ dữ liệu tải nền');
eq(out.squads.map((q) => q.name), ['Mới đổi tên', 'Đã xoá'], 'giữ tên đã đổi, đội bị xoá trở lại');

eq([needsDetail(empty()), needsDetail(slot()), needsDetail(slot({ traits: [], specs: {} })), needsDetail(slot({ traits: [], specs: {}, posOvrs: { st: 1 } }))],
  [false, true, true, false], 'ô cần tải chi tiết');
print(failed ? `${failed} lỗi` : 'OK: history đạt');
if (failed) process.exitCode = 1;
