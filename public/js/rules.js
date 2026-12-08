// Luật build — dựng lại từ cách binhbecay.com tính (chưa đối chiếu với game).
export const LEVEL_STEPS = [0, 3, 1, 1, 2, 2, 2, 3, 4, 2, 2, 2, 3, 3];
export const MAX_LEVEL = 13;

export const levelBonus = (lv) =>
  LEVEL_STEPS.slice(0, Math.max(1, Math.min(MAX_LEVEL, lv || 5)) + 1).reduce((a, b) => a + b, 0);

const ALIAS = { ls: 'st', rs: 'st', lf: 'cf', rf: 'cf', lam: 'cam', ram: 'cam', lcm: 'cm', rcm: 'cm',
  ldm: 'cdm', rdm: 'cdm', lcb: 'cb', rcb: 'cb' };
export const posKey = (p) => ALIAS[p.toLowerCase()] ?? p.toLowerCase();

export function baseOvrAt(slot) {
  const { player, posOvrs, pos } = slot;
  const key = posKey(pos);
  const natural = Object.keys(player.position ?? {}).map((k) => k.toLowerCase());
  if (typeof posOvrs?.[key] === 'number') {
    let v = posOvrs[key];
    if (v > 180) { const n = v % 1000; v = n >= 20 && n <= 160 ? n : player.ovr; }
    return { base: v, natural: natural.includes(key) || v >= player.ovr - 2 };
  }
  if (natural.includes(key)) return { base: player.position[key] ?? player.ovr, natural: true };
  return { base: Math.max(40, player.ovr - 5), natural: false };
}

const countBonus = (n) => (n >= 11 ? 4 : n >= 8 ? 3 : n >= 6 ? 2 : n >= 3 ? 1 : 0);
const GRADES = [
  { name: 'Bạch Kim', min: 11, bonus: (n) => (n >= 8 ? 5 : n >= 5 ? 4 : 0) },
  { name: 'Vàng', min: 8, bonus: (n) => (n >= 8 ? 4 : n >= 6 ? 3 : n >= 3 ? 2 : 0) },
  { name: 'Bạc', min: 5, bonus: (n) => (n >= 6 ? 3 : n >= 3 ? 1 : 0) },
  { name: 'Đồng', min: 3, bonus: (n) => (n >= 6 ? 2 : n >= 3 ? 1 : 0) },
];

export function teamColors(slots, seasonName = () => null) {
  const filled = slots.map((s, i) => ({ s, i })).filter((x) => x.s.player);
  const groups = new Map();
  const add = (kind, name, i, icon) => {
    if (!name) return;
    const key = `${kind}|${name}`;
    if (!groups.has(key)) groups.set(key, { kind, name, icon, members: new Set() });
    groups.get(key).members.add(i);
  };
  for (const { s, i } of filled) {
    for (const c of s.clubs ?? []) add('CLB', c.name, i, c.thumb);
    add('Quốc gia', s.nation?.name, i, s.nation?.thumb);
    add('Mùa thẻ', seasonName(s.player.class_id), i);
  }
  const perSlot = slots.map(() => ({ team: 0, grade: 0 }));
  const active = [];
  for (const g of groups.values()) {
    const bonus = countBonus(g.members.size);
    if (!bonus) continue;
    active.push({ kind: g.kind, name: g.name, icon: g.icon, count: g.members.size, bonus, members: [...g.members] });
    for (const i of g.members) perSlot[i].team = Math.max(perSlot[i].team, bonus);
  }
  let silverOn = false;
  for (const g of GRADES) {
    const members = filled.filter((x) => x.s.lv >= g.min);
    const bonus = g.bonus(members.length);
    if (g.name === 'Bạc') silverOn = bonus > 0;
    if (!bonus) continue;
    if (!(g.name === 'Đồng' && silverOn)) {
      active.push({ kind: 'Thẻ cộng', name: g.name, count: members.length, bonus, members: members.map((x) => x.i) });
    }
    // Đồng vẫn áp cho cầu thủ +3/+4 dù Bạc đã kích (giống nguồn: lấy mức cao nhất họ đủ điều kiện)
    for (const { i } of members) perSlot[i].grade = Math.max(perSlot[i].grade, bonus);
  }
  active.sort((a, b) => b.bonus - a.bonus || b.count - a.count);
  return { active, perSlot };
}

export function slotOvr(slot, bonus = { team: 0, grade: 0 }) {
  if (!slot.player) return null;
  const { base, natural } = baseOvrAt(slot);
  const card = base + levelBonus(slot.lv);
  const coach = Math.max(0, (slot.coach || 5) - 1);
  return { base, natural, card, coach, team: bonus.team, grade: bonus.grade,
    total: card + coach + bonus.team + bonus.grade };
}

export function summarize(slots, seasonName) {
  const colors = teamColors(slots, seasonName);
  const ovrs = slots.map((s, i) => slotOvr(s, colors.perSlot[i]));
  const filled = slots.map((s, i) => ({ s, o: ovrs[i] })).filter((x) => x.s.player);
  const avg = (list) => (list.length ? Math.round(list.reduce((a, x) => a + x.o.total, 0) / list.length) : 0);
  const line = (p) => {
    const k = posKey(p);
    if (k === 'gk') return 'gk';
    if (['sw', 'cb', 'lb', 'rb', 'lwb', 'rwb'].includes(k)) return 'df';
    return ['st', 'cf', 'lw', 'rw'].includes(k) ? 'fw' : 'mf';
  };
  return {
    ...colors, ovrs, count: filled.length, avg: avg(filled),
    fw: avg(filled.filter((x) => line(x.s.pos) === 'fw')),
    mf: avg(filled.filter((x) => line(x.s.pos) === 'mf')),
    df: avg(filled.filter((x) => ['df', 'gk'].includes(line(x.s.pos)))),
    salary: filled.reduce((a, x) => a + (x.s.player.pay || 0), 0),
    price: filled.reduce((a, x) => a + (priceOf(x.s) || 0), 0),
    unpriced: filled.filter((x) => !priceOf(x.s)).length,
  };
}

// giá chỉ hợp lệ khi đúng cấp thẻ đang chọn
export const priceOf = (s) => (s.price && s.price.grade === s.lv && s.price.value > 0 ? s.price.value : 0);

// đơn vị như trong game: k = nghìn, m = triệu, b = tỷ, t = nghìn tỷ
export function formatBp(v) {
  if (!v) return '—';
  const f = (x, u) => `${x.toLocaleString('en-US', { maximumFractionDigits: x >= 100 ? 0 : 2 })}${u}`;
  if (v >= 1e12) return f(v / 1e12, 't');
  if (v >= 1e9) return f(v / 1e9, 'b');
  if (v >= 1e6) return f(v / 1e6, 'm');
  return v >= 1e3 ? f(v / 1e3, 'k') : String(v);
}

// Khi tìm theo tên, nguồn xếp theo độ khớp tên chứ không theo `sort`, nên xếp lại ở đây.
export function sortPlayers(list, sort) {
  const price = (p, none) => p.vn_market?.price || none;
  const by = {
    'ovr-desc': (a, b) => b.ovr - a.ovr,
    'pay-asc': (a, b) => a.pay - b.pay || b.ovr - a.ovr,
    'price-asc': (a, b) => price(a, Number.MAX_SAFE_INTEGER) - price(b, Number.MAX_SAFE_INTEGER),
    'price-desc': (a, b) => price(b, 0) - price(a, 0),
  }[sort];
  return by ? [...list].sort(by) : list; // không biết cách xếp (vd: dùng nhiều) thì giữ nguyên
}
