// Vẽ đội hình ra PNG bằng canvas (ảnh đi qua proxy nên canvas không bị "nhiễm bẩn").
// Thẻ vẽ theo đúng tỉ lệ của buildCardEl + CSS .fc-* : 1u = 1cqw = 1% bề rộng thẻ.
import { img } from './api.js';

export const FRAME_PATH = 'M12 4 L36 4 L50 1 L64 4 L88 4 L97 13 L97 104 L50 133 L3 104 L3 13 Z';

const W = 1200, HEAD = 150, PITCH = 1200;
const CARD = Math.min(0.128 * W, 0.141 * PITCH);
const BENCH_CARD = 140, BENCH_GAP = 24;
const TEXT = '#f3f4f1', MUTED = '#8c929c', LIVE = '#2ea043', GOLD = '#d4a853', WARN = '#e09f3e';
const DISP = "'Barlow Condensed', 'DIN Condensed', sans-serif";
const BODY = "'Be Vietnam Pro', system-ui, -apple-system, sans-serif";
const TIERS = {
  'lv-low': [['#5a647a', '#5a647a'], '#fff'],
  'lv-bronze': [['#cd8549', '#9a5b28'], '#fff'],
  'lv-silver': [['#eef2f7', '#aeb9c9'], '#101520'],
  'lv-gold': [['#ffe27a', '#dca318'], '#1a1200'],
  'lv-plat': [['#8bf3ff', '#d494ff'], '#120822'],
};
const GRADE_EMBLEM = { 'Bạch Kim': ['+11', 'lv-plat'], 'Vàng': ['+8', 'lv-gold'], 'Bạc': ['+5', 'lv-silver'], 'Đồng': ['+3', 'lv-bronze'] };

// ảnh hỏng hoặc treo: thử lại một lần rồi bỏ qua, không làm hỏng cả lần xuất
const loadOnce = (src) => new Promise((ok) => {
  const i = new Image();
  const timer = setTimeout(() => ok(null), 12000);
  i.onload = () => { clearTimeout(timer); ok(i); };
  i.onerror = () => { clearTimeout(timer); ok(null); };
  i.src = src;
});
async function loadAll(urls) {
  const unique = [...new Set(urls.filter(Boolean))];
  const loaded = await Promise.all(unique.map(async (u) => (await loadOnce(img(u))) ?? loadOnce(`${img(u)}&r=1`)));
  const map = new Map(unique.map((u, k) => [u, loaded[k]]));
  return (u) => (u ? map.get(u) ?? null : null);
}

const font = (size, weight = 700, family = BODY) => `${weight} ${size}px ${family}`;
// canvas không tự tải web font: phải nạp trước khi đo và vẽ; lỗi mạng hoặc quá 2,5 giây thì dùng font dự phòng
const FONT_WAIT = 2500;
const loadFonts = (sample) => Promise.race([Promise.all([
  ...[600, 700, 800].map((w) => document.fonts.load(`${w} 20px 'Barlow Condensed'`, sample)),
  ...[600, 700].map((w) => document.fonts.load(`${w} 20px 'Be Vietnam Pro'`, sample)),
]).catch(() => {}), new Promise((done) => setTimeout(done, FONT_WAIT))]);

function ellipsize(g, str, max) {
  if (g.measureText(str).width <= max) return str;
  let s = str;
  while (s && g.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}
function text(g, str, x, y, size, { color = TEXT, align = 'center', max, weight = 700, family = BODY, base = 'alphabetic', shadow = false } = {}) {
  g.save();
  g.font = font(size, weight, family);
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = base;
  if (shadow) { g.shadowColor = 'rgba(0,0,0,0.95)'; g.shadowBlur = 5; g.shadowOffsetY = 2; }
  g.fillText(max ? ellipsize(g, str, max) : str, x, y);
  g.restore();
}
const width = (g, str, size, weight = 700, family = BODY) => { g.font = font(size, weight, family); return g.measureText(str).width; };

function box(g, x, y, w, h, r, fill, stroke) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.2; g.stroke(); }
}
function gradient(g, x0, y0, x1, y1, colors) {
  const grad = g.createLinearGradient(x0, y0, x1, y1);
  colors.forEach((c, k) => grad.addColorStop(k / Math.max(1, colors.length - 1), c));
  return grad;
}
// object-fit: contain
function contain(g, image, x, y, w, h, alignBottom = false) {
  if (!image?.width || !image?.height) return;
  const s = Math.min(w / image.width, h / image.height);
  const dw = image.width * s, dh = image.height * s;
  g.drawImage(image, x + (w - dw) / 2, y + (alignBottom ? h - dh : (h - dh) / 2), dw, dh);
}

function frame(g, c, image, x, y, w, h) {
  g.save();
  g.shadowColor = c.natural ? 'rgba(0,0,0,0.78)' : 'rgba(224,159,62,0.85)';
  g.shadowBlur = c.natural ? 14 : 12;
  g.shadowOffsetY = c.natural ? 7 : 2;
  if (image) {
    contain(g, image, x, y, w, h);
  } else {
    // viewBox 100×136 đặt giữa khung, như thẻ <svg> trên web
    const s = Math.min(w / 100, h / 136);
    g.translate(x + (w - 100 * s) / 2, y + (h - 136 * s) / 2);
    g.scale(s, s);
    const path = new Path2D(FRAME_PATH);
    const bg = g.createLinearGradient(0, 0, 100, 136);
    bg.addColorStop(0, c.palette.c1);
    bg.addColorStop(0.56, c.palette.c2);
    bg.addColorStop(1, c.palette.c3);
    g.fillStyle = bg;
    g.fill(path);
    g.shadowColor = 'transparent';
    g.strokeStyle = gradient(g, 0, 0, 100, 136, [c.palette.rim, '#ffffffbf', c.palette.c3]);
    g.lineWidth = 2.4;
    g.stroke(path);
    g.globalAlpha = 0.14;
    g.fillStyle = c.palette.glow;
    g.fill(new Path2D('M8 54 L92 18 L92 34 L8 70 Z'));
  }
  g.restore();
}

// (x, y) là góc trên trái của thẻ rộng w
function drawCard(g, c, pic, x, y, w) {
  const u = w / 100, h = w * 1.38;
  frame(g, c, pic(c.frame), x, y, w, h);
  const portrait = pic(c.thumb);
  if (portrait) contain(g, portrait, x + w * 0.25, y + h * 0.11, w * 0.68, h * 0.6, true);

  // OVR + vị trí
  const posLabel = c.natural ? c.pos : `⚠${c.pos}`;
  const colW = Math.max(width(g, String(c.ovr), 23 * u, 800, DISP), width(g, posLabel, 11 * u));
  const cx = x + w * 0.11 + colW / 2, top = y + h * 0.13;
  text(g, String(c.ovr), cx, top, 23 * u, { weight: 800, family: DISP, base: 'top', color: '#fff', shadow: true });
  text(g, posLabel, cx, top + 22 * u, 11 * u, { base: 'top', color: c.natural ? TEXT : WARN, shadow: true });

  // thanh tên + icon mùa
  const nbX = x + w * 0.1, nbW = w * 0.8, nbH = 18.5 * u, nbY = y + h * (1 - 0.17) - nbH;
  box(g, nbX, nbY, nbW, nbH, 3, 'rgba(12,13,15,0.92)', 'rgba(255,255,255,0.16)');
  const icon = pic(c.seasonIcon);
  const iconW = icon ? 15 * u + 3 * u : 0;
  g.font = font(10.5 * u);
  const name = ellipsize(g, c.name, nbW - 7.6 * u - iconW);
  const lineW = iconW + g.measureText(name).width;
  let left = nbX + (nbW - lineW) / 2;
  if (icon) { contain(g, icon, left, nbY + (nbH - 12 * u) / 2, 15 * u, 12 * u); left += iconW; }
  text(g, name, left, nbY + nbH / 2 + 0.5 * u, 10.5 * u, { align: 'left', base: 'middle', color: '#fff', shadow: true });

  // +cấp: nghiêng, đúng màu bậc
  const [colors, ink] = TIERS[c.lvClass] ?? TIERS['lv-low'];
  const lvText = `+${c.lv}`;
  const lvW = Math.max(20 * u, width(g, lvText, 10.5 * u, 800, DISP)) + 9 * u, lvH = 15 * u;
  const lvX = x + w + 4 * u - lvW, lvY = y + h * (1 - 0.31) - lvH;
  g.save();
  g.translate(lvX + lvW / 2, lvY + lvH / 2);
  g.transform(1, 0, Math.tan((-10 * Math.PI) / 180), 1, 0, 0);
  g.shadowColor = 'rgba(0,0,0,0.9)';
  g.shadowBlur = 5;
  g.shadowOffsetY = 2;
  box(g, -lvW / 2, -lvH / 2, lvW, lvH, 2, gradient(g, -lvW / 2, -lvH / 2, lvW / 2, lvH / 2, colors));
  g.shadowColor = 'transparent';
  text(g, lvText, 0, 0.5 * u, 10.5 * u, { weight: 800, family: DISP, base: 'middle', color: ink });
  g.restore();

  // lương: lục giác đáy khiên
  const pw = 23.5 * u, ph = 19.5 * u, px = x + (w - pw) / 2, py = y + h * 0.98 - ph;
  g.beginPath();
  g.moveTo(px + pw * 0.25, py);
  g.lineTo(px + pw * 0.75, py);
  g.lineTo(px + pw, py + ph / 2);
  g.lineTo(px + pw * 0.75, py + ph);
  g.lineTo(px + pw * 0.25, py + ph);
  g.lineTo(px, py + ph / 2);
  g.closePath();
  g.fillStyle = 'rgba(12,13,15,0.94)';
  g.fill();
  g.strokeStyle = 'rgba(255,255,255,0.8)';
  g.lineWidth = 1;
  g.stroke();
  text(g, String(c.pay), x + w / 2, py + ph / 2 + 0.5 * u, 10 * u, { weight: 800, family: DISP, base: 'middle', color: '#fff' });

  // chỉ số ẩn vàng trên góc phải
  c.goldTraits.forEach((url, k) => {
    const r = 11.5 * u, gx = x + w + 5 * u - r, gy = y - h * 0.03 + r + k * (2 * r + 3 * u);
    g.save();
    g.beginPath();
    g.arc(gx, gy, r, 0, Math.PI * 2);
    const grad = g.createRadialGradient(gx - r * 0.3, gy - r * 0.4, 0, gx, gy, r);
    grad.addColorStop(0, '#fff8d6');
    grad.addColorStop(0.68, '#e0a71f');
    grad.addColorStop(1, '#6d4702');
    g.fillStyle = grad;
    g.shadowColor = 'rgba(212,168,83,0.9)';
    g.shadowBlur = 7;
    g.fill();
    g.shadowColor = 'transparent';
    g.strokeStyle = '#fff2b2';
    g.lineWidth = 1.5;
    g.stroke();
    const badge = pic(url);
    if (badge) { g.clip(); contain(g, badge, gx - r + 2 * u, gy - r + 2 * u, 2 * r - 4 * u, 2 * r - 4 * u); }
    else text(g, '★', gx, gy, 10.5 * u, { weight: 800, base: 'middle', color: '#2b1800' });
    g.restore();
  });

  // giá trên đầu thẻ
  if (c.price) {
    const size = 16 * u, tw = width(g, c.price, size, 800, DISP) + 18 * u, th = size * 1.15 + 4 * u;
    const tx = x + (w - tw) / 2, ty = y - th / 2;
    box(g, tx, ty, tw, th, th / 2, '#0c0d0f', GOLD);
    text(g, c.price, x + w / 2, ty + th / 2 + 0.5 * u, size, { weight: 800, family: DISP, base: 'middle', color: '#ffd57a' });
  }
}

function drawEmpty(g, label, x, y, w) {
  const h = w * 1.36;
  g.save();
  g.beginPath();
  [[0.12, 0], [0.88, 0], [1, 0.08], [1, 0.8], [0.5, 1], [0, 0.8], [0, 0.08]]
    .forEach(([px, py], k) => g[k ? 'lineTo' : 'moveTo'](x + px * w, y + py * h));
  g.closePath();
  g.fillStyle = 'rgba(12,13,15,0.55)';
  g.fill();
  g.setLineDash([6, 5]);
  g.strokeStyle = 'rgba(243,244,241,0.24)';
  g.lineWidth = 1.6;
  g.stroke();
  g.restore();
  text(g, '+', x + w / 2, y + h * 0.42, w * 0.3, { base: 'middle', color: MUTED });
  text(g, label, x + w / 2, y + h * 0.65, w * 0.15, { base: 'middle', color: MUTED });
}

// cỏ lì, cùng radial-gradient với #pitch
function turf(g, top) {
  const grad = g.createRadialGradient(W / 2, top + PITCH * 0.48, 0, W / 2, top + PITCH * 0.48, W * 0.78);
  grad.addColorStop(0, '#1a3328');
  grad.addColorStop(0.6, '#12231c');
  grad.addColorStop(1, '#0d1914');
  return grad;
}

// cùng nét với <svg class="pitch-lines"> (viewBox 1000×720, kéo giãn theo khung)
function drawPitch(g, top) {
  g.save();
  g.fillStyle = turf(g, top);
  g.fillRect(0, top, W, PITCH);
  g.translate(0, top);
  const sx = W / 1000, sy = PITCH / 720;
  const shape = (d) => { const p = new Path2D(); p.addPath(new Path2D(d), new DOMMatrix([sx, 0, 0, sy, 0, 0])); return p; };
  const field = shape('M92 28 L908 28 L972 692 L28 692 Z');
  g.fillStyle = 'rgba(243,244,241,0.015)';
  g.fill(field);
  g.strokeStyle = 'rgba(243,244,241,0.24)';
  g.lineWidth = 2.6;
  g.stroke(field);
  for (const d of ['M60 352 L940 352', 'M315 28 L685 28 L704 132 L296 132 Z', 'M402 28 L598 28 L606 68 L394 68 Z',
    'M432 132 Q500 168 568 132', 'M274 568 L726 568 L748 692 L252 692 Z', 'M382 640 L618 640 L628 692 L372 692 Z',
    'M420 568 Q500 528 580 568', 'M92 48 Q112 48 114 28', 'M908 48 Q888 48 886 28', 'M28 668 Q54 668 58 692',
    'M972 668 Q946 668 942 692']) g.stroke(shape(d));
  g.stroke(shape('M388 352 a112 62 0 1 0 224 0 a112 62 0 1 0 -224 0'));
  g.stroke(shape('M500 308 L552 352 L500 396 L448 352 Z'));
  g.restore();
}

function drawHeader(g, v) {
  text(g, v.name, 40, 68, 52, { align: 'left', max: 760, weight: 800, family: DISP });
  text(g, `${v.formation} · Lương ${v.salary}/${v.cap}`, 40, 106, 24, { align: 'left', color: v.salary > v.cap ? '#d64550' : MUTED });
  text(g, `Tổng giá đá chính: ${v.price}${v.unpriced ? ` (thiếu ${v.unpriced} giá)` : ''}`, 40, 138, 24, { align: 'left', color: GOLD, max: 780 });
  text(g, v.avg, W - 40, 84, 84, { align: 'right', color: TEXT, weight: 800, family: DISP });
  text(g, `OVR (${v.count}/11)`, W - 40, 110, 18, { align: 'right', color: MUTED });
  text(g, `Công ${v.fw} · Giữa ${v.mf} · Thủ ${v.df}`, W - 40, 138, 20, { align: 'right' });
}

// xếp chip team color thành nhiều hàng; trả về vị trí từng chip để biết chiều cao trước khi vẽ
function layoutColors(g, colors) {
  let x = 40, row = 0;
  const chips = colors.map((c) => {
    const label = c.kind === 'Thẻ cộng' ? `Thẻ ${c.name}` : c.name;
    const bonus = `${c.count} · +${c.bonus}`;
    const lw = Math.min(360, width(g, label, 20));
    const w = 54 + lw + 12 + width(g, bonus, 19) + 14;
    if (x > 40 && x + w > W - 40) { x = 40; row++; }
    const chip = { ...c, label, bonus, lw, x, row, w };
    x += w + 10;
    return chip;
  });
  return { chips, height: (chips.length ? row + 1 : 1) * 46 };
}
function drawColors(g, chips, pic, top) {
  if (!chips.length) {
    text(g, 'Chưa có team color kích hoạt', 40, top + 24, 20, { align: 'left', color: MUTED });
    return;
  }
  for (const c of chips) {
    const y = top + c.row * 46;
    box(g, c.x, y, c.w, 38, 5, '#1c1f24', c.kind === 'Thẻ cộng' ? '#d4a85377' : c.kind === 'Mùa thẻ' ? '#4f86c677' : '#3a404a');
    const icon = pic(c.icon);
    if (icon) {
      contain(g, icon, c.x + 10, y + 5, 30, 28);
    } else {
      const grade = c.kind === 'Thẻ cộng' ? GRADE_EMBLEM[c.name] ?? GRADE_EMBLEM['Đồng'] : null;
      const fill = grade ? gradient(g, c.x + 10, y, c.x + 40, y + 38, TIERS[grade[1]][0])
        : c.kind === 'CLB' ? '#2563eb' : c.kind === 'Mùa thẻ' ? '#60a5fa' : '#d97706';
      box(g, c.x + 10, y + 7, 30, 24, 4, fill);
      const mark = grade ? grade[0] : c.kind === 'Mùa thẻ' ? '★' : c.name.slice(0, 2).toUpperCase();
      text(g, mark, c.x + 25, y + 19.5, 13, { weight: 800, base: 'middle', color: grade ? TIERS[grade[1]][1] : '#fff' });
    }
    text(g, c.label, c.x + 50, y + 20, 20, { align: 'left', base: 'middle', max: c.lw + 1 });
    text(g, c.bonus, c.x + c.w - 14, y + 20, 19, { align: 'right', base: 'middle', color: c.kind === 'Thẻ cộng' ? GOLD : LIVE });
  }
}

/**
 * view: { name, formation, avg, count, fw, mf, df, salary, cap, price, unpriced, benchPrice,
 *   starters: [{ top, left, pos, card|null }] ×11, bench: [card|null] ×7, colors: sum.active }
 */
export async function renderPng(view) {
  const cards = [...view.starters.map((s) => s.card), ...view.bench].filter(Boolean);
  const pic = await loadAll([
    ...cards.flatMap((c) => [c.frame, c.thumb, c.seasonIcon, ...c.goldTraits]),
    ...view.colors.map((c) => c.icon),
  ]);

  await loadFonts(`${view.name} ${cards.map((c) => c.name).join(' ')} 0123456789+Đệ`);
  const measure = document.createElement('canvas').getContext('2d');
  const colors = layoutColors(measure, view.colors);
  const colorsTop = HEAD + PITCH + 24;
  const benchTop = colorsTop + colors.height + 22;
  const H = Math.round(benchTop + 34 + 26 + BENCH_CARD * 1.38 + 36);

  const cv = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = cv.getContext('2d');
  g.fillStyle = '#0c0d0f';
  g.fillRect(0, 0, W, H);
  drawHeader(g, view);
  drawPitch(g, HEAD);

  for (const s of view.starters) {
    const w = s.card ? CARD : CARD * (11.6 / 12.8);
    const h = w * (s.card ? 1.38 : 1.36);
    const x = (s.left / 100) * W - w / 2, y = HEAD + (s.top / 100) * PITCH - h / 2;
    if (s.card) drawCard(g, s.card, pic, x, y, w);
    else drawEmpty(g, s.pos, x, y, w);
  }

  drawColors(g, colors.chips, pic, colorsTop);

  const filled = view.bench.filter(Boolean).length;
  text(g, `DỰ BỊ ${filled}/${view.bench.length}${view.benchPrice ? ` · ${view.benchPrice}` : ''}`, 40, benchTop + 24, 26, { align: 'left', color: TEXT, weight: 800, family: DISP });
  const rowW = view.bench.length * BENCH_CARD + (view.bench.length - 1) * BENCH_GAP;
  view.bench.forEach((c, k) => {
    const x = (W - rowW) / 2 + k * (BENCH_CARD + BENCH_GAP), y = benchTop + 34 + 26;
    if (c) drawCard(g, c, pic, x, y, BENCH_CARD);
    else drawEmpty(g, `SUB ${k + 1}`, x, y, BENCH_CARD);
  });

  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('Không tạo được ảnh');
  return blob;
}

export async function exportPng(view) {
  const blob = await renderPng(view);
  return new File([blob], `${view.name.replace(/[\\/:*?"<>|]/g, '-')}.png`, { type: 'image/png' });
}

export function downloadFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
