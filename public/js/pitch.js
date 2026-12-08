// Toạ độ (% trên, % trái) phân bổ rộng kiểu sân 3D phối cảnh & thuật toán tách thẻ chồng nhau (cả ngang lẫn dọc).
const C = {
  GK: [90.5, 50], SW: [79, 50],
  LB: [72.5, 11], LCB: [74.5, 34.5], CB: [71.5, 50], RCB: [74.5, 65.5], RB: [72.5, 89],
  LWB: [62, 10], RWB: [62, 90],
  LDM: [56, 34], CDM: [56, 50], RDM: [56, 66],
  LM: [44.5, 11], LCM: [45.5, 31], CM: [46, 50], RCM: [45.5, 69], RM: [44.5, 89],
  LAM: [33, 22], CAM: [35, 50], RAM: [33, 78],
  LW: [23, 15], LF: [25, 29], CF: [32.5, 50], RF: [25, 71], RW: [23, 85],
  LS: [13.5, 35], ST: [13.5, 50], RS: [13.5, 65],
};

export function layout(positions) {
  const pts = positions.map((pos) => {
    const [top, left] = C[pos] ?? [50, 50];
    return { pos, top, left };
  });
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  for (let pass = 0; pass < 14; pass++) {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i], b = pts[j];
        const dx = Math.abs(a.left - b.left), dy = Math.abs(a.top - b.top);
        // Hai thẻ cùng cột dọc quá sát nhau (vd ST-CAM, CAM-CDM, CB-GK) -> tách dọc để không chạm nhau & đủ chỗ cho giá
        if (dx < 11.5 && dy < 20.5) {
          const [u, d] = a.top <= b.top ? [a, b] : [b, a];
          const pushY = (21 - dy) / 2;
          u.top = clamp(u.top - pushY, 13, 91);
          d.top = clamp(d.top + pushY, 13, 91.5);
          continue;
        }
        // Hai thẻ cùng hàng ngang quá sát nhau -> tách ngang
        if (dx < 17.5 && dy < 18) {
          const [l, r] = a.left <= b.left ? [a, b] : [b, a];
          const pushX = (18 - dx) / 2;
          l.left = clamp(l.left - pushX, 9, 91);
          r.left = clamp(r.left + pushX, 9, 91);
        }
      }
    }
  }
  return pts;
}
