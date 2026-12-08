import { levelBonus, teamColors, slotOvr, summarize, posKey } from '../public/js/rules.js';
let failed = 0;
const print = (...a) => console.log(...a);
const eq = (got, want, name) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; print(`FAIL ${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`); }
};
const slot = (over = {}) => ({ pos: 'ST', lv: 1, coach: 5, clubs: [], nation: null,
  player: { ovr: 100, pay: 20, class_id: 1, position: { st: 100 } }, ...over });
const squad = (n, over) => Array.from({ length: 11 }, (_, i) => (i < n ? slot(over) : { pos: 'CB', lv: 1 }));

eq([1, 5, 6, 8, 11, 13].map(levelBonus), [3, 9, 11, 18, 24, 30], 'cộng cấp thẻ');
// đối chiếu số liệu thật từ squad-builder: Casillas 109 +8 = 127, Dumfries 119 +6 = 130
eq([109 + levelBonus(8), 119 + levelBonus(6)], [127, 130], 'khớp API');
eq(posKey('RCB'), 'cb', 'bí danh vị trí');
for (const [n, want] of [[2, 0], [3, 1], [6, 2], [8, 3], [11, 4]]) {
  eq(teamColors(squad(n, { clubs: [{ name: 'A' }] })).perSlot[0].team, want, `team color ${n}`);
}
eq(teamColors(squad(8, { clubs: [{ name: 'A' }], nation: { name: 'B' } })).perSlot[0].team, 3, 'không cộng chồng');
for (const [lv, n, want] of [[3, 3, 1], [3, 6, 2], [5, 3, 1], [5, 6, 3], [8, 3, 2], [8, 8, 4], [11, 5, 4], [11, 8, 5]]) {
  eq(teamColors(squad(n, { lv })).perSlot[0].grade, want, `thẻ cộng +${lv} x${n}`);
}
eq(slotOvr(slot({ lv: 5 })).total, 113, 'OVR = 100 + 9 + HLV 4');
eq(slotOvr(slot({ pos: 'CB' })).base, 95, 'trái vị trí');
const s = summarize(squad(3, { price: { value: 5, grade: 1 } }));
eq([s.count, s.salary, s.price, s.unpriced], [3, 60, 15, 0], 'tổng hợp');
print(failed ? `${failed} lỗi` : 'OK: tất cả kiểm thử đạt');
if (failed) process.exitCode = 1;
