// Ngăn xếp hoàn tác: chụp nhanh toàn bộ data, chỉ giữ trong bộ nhớ. Logic thuần để test được.
export const HISTORY_LIMIT = 30;

export function createHistory(limit = HISTORY_LIMIT) {
  const stack = [];
  return {
    // chạy thao tác của người dùng; chỉ ghi bước khi data thật sự đổi
    record(data, mutate) {
      const before = JSON.stringify(data);
      mutate();
      if (JSON.stringify(data) === before) return false;
      stack.push(before);
      if (stack.length > limit) stack.shift();
      return true;
    },
    pop: () => (stack.length ? JSON.parse(stack.pop()) : null),
    get size() { return stack.length; },
  };
}

// trường do app tải nền theo mã cầu thủ, không phải lựa chọn của người dùng
const FETCHED = ['posOvrs', 'clubs', 'nation', 'traits', 'specs'];
const has = (v) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined);
const allSlots = (data) => data.squads.flatMap((s) => [...s.slots, ...(s.bench ?? [])]);

// Bản chụp có thể cũ hơn dữ liệu tải nền: bù lại từ bản hiện tại, và giữ tên đội
// (đổi tên không phải một bước hoàn tác nên không được bị trả lùi).
export function carryOver(restored, current) {
  const known = new Map();
  for (const slot of allSlots(current)) {
    if (!slot.player) continue;
    const info = known.get(slot.player.id) ?? { price: new Map() };
    for (const k of FETCHED) if (has(slot[k])) info[k] = slot[k];
    if (slot.price) info.price.set(slot.price.grade, slot.price);
    known.set(slot.player.id, info);
  }
  for (const slot of allSlots(restored)) {
    const info = slot.player && known.get(slot.player.id);
    if (!info) continue;
    for (const k of FETCHED) if (has(info[k])) slot[k] = info[k];
    if (slot.price?.grade !== slot.lv && info.price.has(slot.lv)) slot.price = info.price.get(slot.lv);
  }
  const names = new Map(current.squads.map((s) => [s.id, s.name]));
  for (const s of restored.squads) if (names.has(s.id)) s.name = names.get(s.id);
  return restored;
}

// ô chưa từng tải được chi tiết (ví dụ bị hoàn tác trước khi tải xong)
export const needsDetail = (s) => Boolean(s.player)
  && (s.traits == null || s.specs == null || (!s.posOvrs && !s.nation && !s.clubs?.length));
