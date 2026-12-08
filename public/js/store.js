// Lưu nhiều đội trong localStorage của trình duyệt.
const KEY = 'squadlab.v1';
export const BENCH_SIZE = 7;
export const emptySlot = () => ({ player: null, posOvrs: null, clubs: [], nation: null, traits: null, specs: null, extraGoldTrait: null, lv: 1, coach: 5, price: null });
export const newSquad = (n = 1, formation = '4-2-3-1') => ({
  id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  name: `Đội ${n}`,
  formation,
  slots: Array.from({ length: 11 }, emptySlot),
  bench: Array.from({ length: BENCH_SIZE }, emptySlot),
});

export function load() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    if (data?.squads?.length && data.squads.every((s) => s.slots?.length === 11)) {
      for (const s of data.squads) {
        if (!Array.isArray(s.bench) || s.bench.length !== BENCH_SIZE) {
          s.bench = Array.from({ length: BENCH_SIZE }, (_, i) => s.bench?.[i] ?? emptySlot());
        }
      }
      return data;
    }
  } catch { /* dữ liệu hỏng: bắt đầu lại */ }
  const first = newSquad();
  return { current: first.id, squads: [first] };
}
export function save(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

// chỉ giữ trường cần dùng cho gọn
export const slimPlayer = (p) => ({ id: p.id, spid: p.spid ?? null, name: p.name, short: p.name_sort || p.name, thumb: p.thumb,
  class_id: p.class_id, position: p.position ?? {}, pay: p.pay, ovr: p.ovr, profile_id: p.profile_id ?? null });
