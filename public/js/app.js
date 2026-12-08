import * as api from './api.js';
import { $, h, toast, hideToast } from './dom.js';
import { MAX_LEVEL, posKey, sortPlayers, summarize, slotOvr, priceOf, formatBp } from './rules.js';
import { layout } from './pitch.js';
import * as store from './store.js';
import { createHistory, carryOver, needsDetail } from './history.js';
import { encodeSquad, decodeSquad, SHARE_HASH } from './share.js';
import { exportPng, downloadFile, FRAME_PATH } from './export.js';

const BENCH_OFFSET = 11;
const undoStack = createHistory();
let boot, data, seasons, traitMap = new Map(), goldTraitList = [];
let selected = null; // 0..10 = đá chính, 11..17 = dự bị
let searchAbort = null;
const SEARCH_PAGE = 30; // số cầu thủ mỗi lần hiện thêm trong bảng tìm kiếm
let suggestAbort = null;
let hoverTcKey = null;
let hoverTcTimer = null;
let pinnedTcKey = null;
let lastSum = null;
let mobFilterOpen = false;
let intelTab = 'list'; // 'list' | 'chart'
let benchOpen = false;
const filters = { q: '', pos: [], classIds: '', nation: '', league: '', club: '', sort: 'ovr-desc', payMax: '', priceMax: '', fitPay: false };
// cầu thủ đã chọn từ gợi ý: kết quả chỉ còn các mùa thẻ của người này
filters.person = null;
const personOf = (p) => ({ profile_id: p.profile_id ?? null, name: p.name, label: p.name_sort || p.short || p.name });

const ALL_POS = [
  ['st', 'ST', 'fw'], ['cf', 'CF', 'fw'], ['lw', 'LW', 'fw'], ['rw', 'RW', 'fw'],
  ['cam', 'CAM', 'mf'], ['lm', 'LM', 'mf'], ['rm', 'RM', 'mf'], ['cm', 'CM', 'mf'], ['cdm', 'CDM', 'mf'],
  ['lwb', 'LWB', 'df'], ['rwb', 'RWB', 'df'], ['lb', 'LB', 'df'], ['rb', 'RB', 'df'], ['cb', 'CB', 'df'],
  ['gk', 'GK', 'df'],
];

const isMobile = () => matchMedia('(max-width: 860px)').matches;
const squad = () => data.squads.find((s) => s.id === data.current) ?? data.squads[0];
const formation = () => boot.formations.find((f) => f.key === squad().formation) ?? boot.formations[0];
const points = () => layout(formation().positions);
const slots = () => squad().slots.map((s, i) => ({ ...s, pos: formation().positions[i] }));
const benchSlots = () => squad().bench ?? (squad().bench = Array.from({ length: store.BENCH_SIZE }, store.emptySlot));
const isBenchIdx = (i) => i !== null && i >= BENCH_OFFSET;
const getSlot = (i) => (i === null ? null : (i < BENCH_OFFSET ? squad().slots[i] : benchSlots()[i - BENCH_OFFSET]));
const setSlot = (i, val) => { if (i < BENCH_OFFSET) squad().slots[i] = val; else benchSlots()[i - BENCH_OFFSET] = val; };
const primaryPos = (p) => Object.keys(p?.position ?? {})[0]?.toUpperCase() || 'SUB';
const slotPos = (i) => (i < BENCH_OFFSET ? formation().positions[i] : primaryPos(getSlot(i)?.player));
const slotOvrAt = (i, sum) => {
  if (i < BENCH_OFFSET) return sum.ovrs[i];
  const s = getSlot(i);
  return s?.player ? slotOvr({ ...s, pos: primaryPos(s.player) }, { team: 0, grade: 0 }) : null;
};
const allSquadSlots = () => [...squad().slots, ...benchSlots()];
// team color "Mùa thẻ" dùng đúng icon của mùa (cả thanh dưới sân và ảnh xuất)
const summary = () => {
  const sum = summarize(slots(), (id) => seasons.get(id)?.name);
  for (const c of sum.active) {
    if (c.kind === 'Mùa thẻ') c.icon = boot.seasons.find((s) => s.name === c.name)?.thumb ?? null;
  }
  return sum;
};
const lvClass = (lv) => `lv-${lv >= 11 ? 'plat' : lv >= 8 ? 'gold' : lv >= 5 ? 'silver' : lv >= 3 ? 'bronze' : 'low'}`;
const chipTier = (lv) => (lv >= 11 ? 't-plat' : lv >= 8 ? 't-gold' : lv >= 5 ? 't-silver' : lv >= 3 ? 't-bronze' : '');
const samePerson = (a, b) => (a.profile_id && b.profile_id ? a.profile_id === b.profile_id : a.name === b.name);
const tcKey = (c) => `${c.kind}|${c.name}`;

function shortBp(v) {
  if (!v || v <= 0) return '—';
  const fmt = (n, dec) => Number(n.toFixed(dec)).toString();
  if (v >= 1e12) return `${fmt(v / 1e12, v >= 1e13 ? 0 : 1)}t`;
  if (v >= 1e9) return `${fmt(v / 1e9, v >= 1e11 ? 0 : 1)}b`;
  if (v >= 999500) return `${Math.round(v / 1e6) || 1}m`;
  if (v >= 1e3) return `${fmt(v / 1e3, v >= 1e5 ? 0 : 1)}k`;
  return String(v);
}

function commit() {
  if (!store.save(data)) toast('Không lưu được vào trình duyệt');
  render();
  schedulePrices();
}

/* ---------- hoàn tác ---------- */
// mọi thay đổi do người dùng đi qua đây; tải nền (giá, chi tiết) không gọi nên không tạo bước
function change(mutate) {
  if (!undoStack.record(data, mutate)) return false;
  hideToast(); // toast "Hoàn tác" cũ không còn trỏ đúng bước
  return true;
}

const undoToast = (msg) => toast(msg, { label: 'Hoàn tác', run: undo });

function undo() {
  const snapshot = undoStack.pop();
  if (!snapshot) return;
  const before = squad().id;
  data = carryOver(snapshot, data);
  if (squad().id !== before) {
    selected = null;
    pinnedTcKey = null;
    closeSheet();
  }
  hideToast();
  commit();
  renderPanel();
  backfillMissing();
  toast('Đã hoàn tác');
}

function backfillMissing() {
  allSquadSlots().forEach((s, idx) => { if (needsDetail(s)) backfillSlotTraits(idx, true); });
}

// ảnh hỏng: thử lại một lần, vẫn hỏng thì ẩn đi
addEventListener('error', (e) => {
  const el = e.target;
  if (!(el instanceof HTMLImageElement)) return;
  if (!el.dataset.retried) {
    el.dataset.retried = '1';
    const src = el.src;
    setTimeout(() => { el.src = `${src}&r=1`; }, 1500);
  } else el.style.visibility = 'hidden';
}, true);

/* ---------- chỉ số ẩn & chỉ số ẩn vàng ---------- */
// nguồn còn giữ tên cũ của vài chỉ số vàng, thường nằm cạnh tên mới trên cùng một thẻ
const TRAIT_ALIAS = { 'chỉ huy tuyến giữa': 'nhạc trưởng', 'sút một chạm': 'dứt điểm 1 chạm' };
const normTrait = (s = '') => {
  const n = s.toLowerCase()
    .replace(/nhạc tưởng/g, 'nhạc trưởng')
    .replace(/\s*\(\s*/g, ' (').replace(/\s*\)\s*/g, ')')
    .replace(/\s+/g, ' ').trim();
  return TRAIT_ALIAS[n] ?? n;
};

function resolveTrait(t) {
  const name = typeof t === 'string' ? t : t?.name;
  if (!name) return null;
  const meta = traitMap.get(normTrait(name));
  // chỉ tin danh sách chỉ số vàng chính thức (có icon); không đoán theo mã
  const gold = Boolean(meta?.gold);
  return { name: meta?.name ?? name, gold, icon: meta?.icon ?? t?.icon ?? null };
}

function extractTraits(props) {
  if (!Array.isArray(props)) return null;
  const seen = new Set();
  const out = [];
  for (const item of props) {
    if (item?.type && item.type !== 'trait') continue;
    const tr = resolveTrait(item);
    if (!tr || seen.has(tr.name)) continue;
    seen.add(tr.name);
    out.push(tr);
  }
  out.sort((a, b) => Number(b.gold) - Number(a.gold));
  return out;
}

function slotTraitsWithExtra(slot) {
  // đội đã lưu có thể giữ cả tên cũ lẫn mới: gộp lại, vàng lên đầu
  const base = [...new Map((slot.traits ?? []).map(resolveTrait).filter(Boolean).map((t) => [t.name, t])).values()]
    .sort((a, b) => Number(b.gold) - Number(a.gold));
  if (slot.lv >= 11 && slot.extraGoldTrait) {
    const extra = resolveTrait(slot.extraGoldTrait);
    if (extra && !base.some((t) => normTrait(t.name) === normTrait(extra.name))) {
      return [{ ...extra, gold: true, isExtra: true }, ...base];
    }
  }
  return base;
}

/* ---------- khung thẻ mùa FC Online ---------- */
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, kids = []) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const k of kids) el.append(k);
  return el;
}

function seasonPalette(name = '') {
  const u = name.toUpperCase();
  if (/\bTM\b|MOMENT/.test(u)) return { c1: '#7a1228', c2: '#2d0713', c3: '#c88d26', rim: '#f8d264', glow: '#ff6b81' };
  if (/ICON|ICN|BDO/.test(u)) return { c1: '#6e582a', c2: '#29200e', c3: '#e8cb7e', rim: '#fff0bd', glow: '#f7d774' };
  if (/TOTY|TY\b|24TY|25TY|23TY|22TY/.test(u)) return { c1: '#153b96', c2: '#08153d', c3: '#e7b93b', rim: '#f8d463', glow: '#60a5fa' };
  if (/TOTS|TS\b|24TS|23TS|25TS/.test(u)) return { c1: '#114757', c2: '#08202c', c3: '#00e6a2', rim: '#6ff7cb', glow: '#34d399' };
  if (/\bDC\b|DECADE|MDL|EU24|24EP/.test(u)) return { c1: '#4d2370', c2: '#1a0c2b', c3: '#b975f5', rim: '#deb8ff', glow: '#c084fc' };
  if (/\bCC\b|LN\b|HG\b|RTN/.test(u)) return { c1: '#2e3f63', c2: '#121b2e', c3: '#9bb3db', rim: '#d5e2f7', glow: '#a5b4fc' };
  return { c1: '#1e4280', c2: '#0c1c3b', c3: '#4794ff', rim: '#93c5fd', glow: '#60a5fa' };
}

function seasonFrameSvg(seasonName, uid) {
  const pal = seasonPalette(seasonName);
  const bgId = `bg-${uid}`, rimId = `rim-${uid}`;
  return svgEl('svg', { class: 'frame-bg', viewBox: '0 0 100 136', fill: 'none', 'aria-hidden': 'true' }, [
    svgEl('defs', {}, [
      svgEl('linearGradient', { id: bgId, x1: 0, y1: 0, x2: 100, y2: 136, gradientUnits: 'userSpaceOnUse' }, [
        svgEl('stop', { offset: '0%', 'stop-color': pal.c1 }),
        svgEl('stop', { offset: '56%', 'stop-color': pal.c2 }),
        svgEl('stop', { offset: '100%', 'stop-color': pal.c3 }),
      ]),
      svgEl('linearGradient', { id: rimId, x1: 0, y1: 0, x2: 100, y2: 136, gradientUnits: 'userSpaceOnUse' }, [
        svgEl('stop', { offset: '0%', 'stop-color': pal.rim }),
        svgEl('stop', { offset: '50%', 'stop-color': '#ffffff', 'stop-opacity': '0.75' }),
        svgEl('stop', { offset: '100%', 'stop-color': pal.c3 }),
      ]),
    ]),
    svgEl('path', {
      d: FRAME_PATH,
      fill: `url(#${bgId})`, stroke: `url(#${rimId})`, 'stroke-width': '2.4',
    }),
    svgEl('path', { d: 'M8 54 L92 18 L92 34 L8 70 Z', fill: pal.glow, 'fill-opacity': '0.14' }),
  ]);
}

function buildCardEl(slot, ovrTotal, natural, uid) {
  const p = slot.player;
  const season = seasons.get(p.class_id);
  const goldTraits = slotTraitsWithExtra(slot).filter((t) => t.gold);

  const card = h('div', { class: 'fco-card' });
  if (season?.bg) {
    const bgImg = h('img', { class: 'frame-img', src: api.img(season.bg), alt: '' });
    bgImg.addEventListener('error', () => {
      if (bgImg.dataset.retried && !card.querySelector('svg.frame-bg')) {
        card.prepend(seasonFrameSvg(season?.name ?? '', uid));
      }
    });
    card.append(bgImg);
  } else {
    card.append(seasonFrameSvg(season?.name ?? '', uid));
  }

  const pr = uid === 'hero' ? 0 : (priceOf(slot) || cachedPrice(p.id, slot.lv) || 0);
  card.append(...[
    pr > 0 && h('span', { class: 'fc-price num', title: `Giá +${slot.lv}: ${formatBp(pr)} BP` }, shortBp(pr)),
    h('div', { class: 'fc-tl' },
      h('span', { class: 'fc-ovr num' }, String(ovrTotal)),
      h('span', { class: `fc-pos ${natural ? '' : 'off'}` }, natural ? slot.pos : `⚠${slot.pos}`)),
    p.thumb && h('img', { class: 'fc-portrait', src: api.img(p.thumb), alt: '' }),
    goldTraits.length > 0 && h('div', { class: 'fc-gold-traits' },
      ...goldTraits.slice(0, 2).map((t) => h('span', { class: 'fc-gt-badge', title: `Chỉ số ẩn vàng: ${t.name}` },
        t.icon ? h('img', { src: api.img(t.icon), alt: t.name }) : h('span', {}, '★')))),
    h('span', { class: `fc-lv num ${lvClass(slot.lv)}` }, `+${slot.lv}`),
    h('div', { class: 'fc-namebar' },
      season?.thumb && h('img', { class: 'fc-simg', src: api.img(season.thumb), alt: '' }),
      h('span', { class: 'fc-name' }, p.short)),
    h('span', { class: 'fc-pay num', title: `Lương ${p.pay}` }, String(p.pay)),
  ].filter(Boolean));
  return card;
}

const SPECIAL_BUILD_RE = /special|đặc biệt|unique/i;

function resolveBuild(pop, fallbackPlayer = null) {
  const fromId = pop?.build_id ? boot?.builds?.[String(pop.build_id)] : null;
  const fromShort = fallbackPlayer?.buildShort || pop?.build || null;
  // Ưu tiên chuỗi có chứa Special / Đặc biệt nếu một trong hai nguồn có
  let raw = (fromId && SPECIAL_BUILD_RE.test(fromId)) ? fromId
    : (fromShort && SPECIAL_BUILD_RE.test(fromShort)) ? fromShort
    : (fromShort || fromId || null);
  if (!raw) return { build: null, buildSpecial: false };
  raw = String(raw).trim();
  const buildSpecial = SPECIAL_BUILD_RE.test(raw);
  if (!buildSpecial) {
    if (/^trung bình$/i.test(raw)) raw = 'TB';
    else if (/^sức khỏe$/i.test(raw)) raw = 'To';
  }
  return { build: raw, buildSpecial };
}

function extractSpecs(pop, fallbackPlayer = null) {
  const src = pop || fallbackPlayer;
  if (!src) return null;
  const lf = Number(src.l_foot || fallbackPlayer?.l_foot || 0) || null;
  const rf = Number(src.r_foot || fallbackPlayer?.r_foot || 0) || null;
  const fw = Number(src.foot_weak ?? fallbackPlayer?.foot_weak ?? 0);
  const mainFoot = fw === 1 ? 'l' : fw === 2 ? 'r' : (lf && rf ? (lf > rf ? 'l' : 'r') : 'r');
  const skill = Number(pop?.skill || 0) || null;
  const height = Number(pop?.height || fallbackPlayer?.height || 0) || null;
  const weight = Number(pop?.weight || fallbackPlayer?.weight || 0) || null;
  const { build, buildSpecial } = resolveBuild(pop, fallbackPlayer);
  if (!lf && !rf && !skill && !height && !weight && !build) return null;
  return { lf, rf, mainFoot, skill, height, weight, build, buildSpecial };
}

function effectiveSkill(baseSkill, lv) {
  if (!baseSkill) return 0;
  return lv >= 5 ? Math.min(6, baseSkill + 1) : baseSkill;
}

/* ---------- Mobile Bottom Sheet & Intel Sheet ---------- */
function openSheet() {
  $('#pitchIntel').classList.remove('mob-open');
  $('#panel').classList.add('open');
  $('#sheetBackdrop').classList.add('open');
}
function openIntelSheet() {
  $('#panel').classList.remove('open');
  $('#pitchIntel').classList.add('mob-open');
  $('#sheetBackdrop').classList.add('open');
}
function closeSheet() {
  $('#panel').classList.remove('open');
  $('#pitchIntel').classList.remove('mob-open');
  $('#sheetBackdrop').classList.remove('open');
}

/* ---------- sân & team color dock ---------- */
const slotEls = [];
function renderPitch(sum) {
  const pitch = $('#pitch');
  const pts = points();
  if (!slotEls.length) {
    for (let i = 0; i < 11; i++) {
      const el = h('button', { class: 'slot', type: 'button', onpointerdown: (e) => startDrag(e, i),
        onclick: (e) => { if (e.detail === 0) select(i); } });
      slotEls.push(el);
      pitch.append(el);
    }
  }
  slots().forEach((s, i) => {
    const el = slotEls[i], p = s.player, o = sum.ovrs[i];
    el.style.top = `${pts[i].top}%`;
    el.style.left = `${pts[i].left}%`;
    // thẻ hàng dưới vẽ đè lên hàng trên, để nhãn giá không bị che
    el.style.setProperty('--z', String(2 + Math.floor(pts[i].top / 20)));
    el.dataset.i = i;
    el.classList.toggle('sel', selected === i);
    el.classList.toggle('filled', Boolean(p));
    el.classList.toggle('empty', !p);
    el.classList.toggle('off-pos', Boolean(p && !o.natural));
    el.setAttribute('aria-label', p ? `${s.pos}: ${p.name}, OVR ${o.total}, +${s.lv}` : `${s.pos}: còn trống`);
    el.replaceChildren(p
      ? buildCardEl(s, o.total, o.natural, `slot-${i}`)
      : h('div', { class: 'fco-empty', title: `Bấm để tìm cầu thủ cho ${s.pos}` },
        h('span', { class: 'fco-empty-plus' }, '+'),
        h('span', { class: 'fco-empty-pos' }, s.pos)));
  });
}

function computeSlotTcCount(sum) {
  const counts = Array(11).fill(0);
  for (const c of sum.active) {
    if (c.kind === 'Thẻ cộng') continue;
    for (const i of c.members ?? []) counts[i]++;
  }
  return counts;
}

function applyTcHighlight() {
  const key = hoverTcKey || pinnedTcKey;
  const tc = key && lastSum ? lastSum.active.find((c) => tcKey(c) === key) : null;
  const memberSet = tc ? new Set(tc.members ?? []) : null;
  const tcCounts = lastSum ? computeSlotTcCount(lastSum) : Array(11).fill(0);
  const currentSlots = slots();
  slotEls.forEach((el, i) => {
    el.classList.remove('tc-dim', 'tc-hit', 'tc-dual', 'tc-mini-hit', 'tc-grade-hit');
    if (!tc) return;
    if (!currentSlots[i].player || !memberSet.has(i)) {
      el.classList.add('tc-dim');
    } else if (tc.kind === 'Thẻ cộng') {
      el.classList.add('tc-grade-hit');
    } else if (tc.kind === 'Mùa thẻ') {
      el.classList.add('tc-mini-hit');
    } else if (tcCounts[i] >= 2) {
      el.classList.add('tc-dual');
    } else {
      el.classList.add('tc-hit');
    }
  });
  document.querySelectorAll('#tcDock .tc-chip').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tc === key);
  });
}

function renderTcDock(sum) {
  const dock = $('#tcDock');
  if (pinnedTcKey && !sum.active.some((c) => tcKey(c) === pinnedTcKey)) pinnedTcKey = null;

  const gradeBadge = (name) => {
    if (name === 'Bạch Kim') return ['+11', 'g-plat'];
    if (name === 'Vàng') return ['+8', 'g-gold'];
    if (name === 'Bạc') return ['+5', 'g-silver'];
    return ['+3', 'g-bronze'];
  };

  const makeChip = (c) => {
    const key = tcKey(c);
    const isMini = c.kind === 'Mùa thẻ';
    const isGrade = c.kind === 'Thẻ cộng';
    let icoEl;
    if (c.icon) {
      icoEl = h('img', { src: api.img(c.icon), alt: '' });
    } else if (isGrade) {
      const [txt, cls] = gradeBadge(c.name);
      icoEl = h('span', { class: `tc-emblem ${cls}` }, txt);
    } else if (isMini) {
      icoEl = h('span', { class: 'tc-emblem k-season' }, '★');
    } else {
      const cls = c.kind === 'CLB' ? 'k-club' : 'k-nation';
      icoEl = h('span', { class: `tc-emblem ${cls}` }, c.name.slice(0, 2).toUpperCase());
    }
    return h('button', {
      type: 'button',
      class: `tc-chip ${isMini ? 'mini' : isGrade ? 'grade' : ''}`,
      'data-tc': key,
      title: `${c.kind}: ${c.name} (${c.count} cầu thủ, +${c.bonus}) · Di chuột để soi, bấm để ghim`,
      onmouseenter: () => {
        if (isMobile()) return;
        clearTimeout(hoverTcTimer);
        if (hoverTcKey !== key) { hoverTcKey = key; applyTcHighlight(); }
      },
      onmouseleave: () => {
        if (isMobile()) return;
        clearTimeout(hoverTcTimer);
        hoverTcTimer = setTimeout(() => { hoverTcKey = null; applyTcHighlight(); }, 85);
      },
      onclick: () => { pinnedTcKey = pinnedTcKey === key ? null : key; applyTcHighlight(); },
    },
    icoEl,
    h('span', {}, isGrade ? `Thẻ ${c.name}` : c.name),
    h('span', { class: 'tc-bonus num' }, `${c.count} · +${c.bonus}`));
  };

  const mainTcs = sum.active.filter((c) => c.kind === 'CLB' || c.kind === 'Quốc gia');
  const miniTcs = sum.active.filter((c) => c.kind === 'Mùa thẻ');
  const gradeTcs = sum.active.filter((c) => c.kind === 'Thẻ cộng');
  const groups = [mainTcs, miniTcs, gradeTcs].filter((g) => g.length > 0);

  const items = [];
  if (!groups.length) {
    items.push(h('span', { class: 'muted' }, 'Chưa có Team color kích hoạt (cần ≥ 3 cầu thủ cùng CLB, quốc gia, mùa hoặc bậc thẻ).'));
  } else {
    groups.forEach((grp, idx) => {
      if (idx > 0) items.push(h('span', { class: 'dock-sep', 'aria-hidden': 'true' }));
      grp.forEach((c) => items.push(makeChip(c)));
    });
  }

  const benchCount = benchSlots().filter((s) => s.player).length;
  const benchBtn = h('button', {
    type: 'button',
    class: `bench-trigger ${benchOpen ? 'open' : ''}`,
    'aria-expanded': String(benchOpen),
    onclick: () => {
      benchOpen = !benchOpen;
      renderBench(lastSum ?? summary());
      renderTcDock(lastSum ?? summary());
      applyTcHighlight();
    },
  },
  h('span', { class: 'd-only' }, 'Cầu thủ dự bị'),
  h('span', { class: 'm-only' }, 'Dự bị'),
  ` (${benchCount}/${store.BENCH_SIZE}) ${benchOpen ? '▾' : '▴'}`);

  const scrolled = dock.querySelector('.tc-dock-list')?.scrollLeft ?? 0;
  dock.replaceChildren(
    h('div', { class: 'tc-dock-list' }, ...items),
    h('div', { class: 'tc-dock-right' }, ...[
      benchBtn,
    ].filter(Boolean)));
  dock.querySelector('.tc-dock-list').scrollLeft = scrolled;
}

/* ---------- Cột mảnh bên phải sân: Tổng giá + Tab (Cầu thủ / Phân tích tuyến) + Chỉ số ẩn ---------- */
function computeLineStats(curSlots, sum) {
  const defs = [
    { key: 'fw', label: 'Công', color: '#d45c5c', match: (k) => ['st', 'cf', 'lw', 'rw'].includes(k) },
    { key: 'mf', label: 'Giữa', color: '#2ea043', match: (k) => ['cam', 'lm', 'rm', 'cm', 'cdm'].includes(k) },
    { key: 'df', label: 'Thủ',  color: '#4f86c6', match: (k) => ['sw', 'cb', 'lb', 'rb', 'lwb', 'rwb', 'gk'].includes(k) },
  ];
  const lines = defs.map((d) => ({ ...d, count: 0, bp: 0, ovrSum: 0, ovr: 0 }));
  curSlots.forEach((sl, i) => {
    if (!sl.player) return;
    const k = posKey(sl.pos);
    const grp = lines.find((l) => l.match(k)) || lines[1];
    grp.count++;
    grp.bp += priceOf(sl) || cachedPrice(sl.player.id, sl.lv) || 0;
    grp.ovrSum += sum.ovrs[i]?.total || 0;
  });
  let totalBp = 0;
  for (const l of lines) {
    l.ovr = l.count ? Math.round(l.ovrSum / l.count) : 0;
    totalBp += l.bp;
  }
  return { lines, totalBp };
}

function buildLineAnalyticsCard(curSlots, sum) {
  const { lines, totalBp } = computeLineStats(curSlots, sum);
  const activeLines = lines.filter((l) => l.count > 0);
  if (!activeLines.length) {
    return h('div', { class: 'intel-card grow' },
      h('div', { class: 'ic-head' }, h('span', {}, 'Phân tích tuyến'), h('span', {}, 'OVR & BP')),
      h('p', { class: 'muted', style: 'padding:14px 2px;font-size:11px' }, 'Thêm cầu thủ vào sân để xem biểu đồ phân bổ tiền BP và sức mạnh OVR từng tuyến.'));
  }

  // 1. Donut SVG phân bổ tiền BP
  const r = 30, C = 2 * Math.PI * r;
  let offset = 0;
  const donutKids = totalBp > 0
    ? lines.filter((l) => l.bp > 0).map((l) => {
      const dash = (l.bp / totalBp) * C;
      const seg = svgEl('circle', {
        cx: 38, cy: 38, r,
        stroke: l.color,
        'stroke-dasharray': `${dash.toFixed(2)} ${(C - dash).toFixed(2)}`,
        'stroke-dashoffset': (-offset).toFixed(2),
      });
      offset += dash;
      return seg;
    })
    : [svgEl('circle', { cx: 38, cy: 38, r, stroke: '#272b32' })];

  const donutEl = h('div', { class: 'donut-wrap' },
    h('div', { class: 'donut-box' },
      svgEl('svg', { class: 'donut-svg', viewBox: '0 0 76 76', 'aria-hidden': 'true' }, donutKids),
      h('div', { class: 'donut-lbl num' },
        h('b', {}, totalBp > 0 ? shortBp(totalBp) : '—'),
        h('span', {}, `${sum.count}/11`))),
    h('div', { class: 'donut-leg' }, ...lines.map((l) => {
      const pct = totalBp > 0 ? Math.round((l.bp / totalBp) * 100) : 0;
      return h('div', { class: 'dl-row', title: `${l.label}: ${l.bp ? formatBp(l.bp) : 'Chưa có giá'} (${pct}%)` },
        h('span', { class: 'dl-l' }, h('i', { class: 'dl-dot', style: `background:${l.color}` }), l.label),
        h('span', { class: 'dl-r num' },
          h('span', { style: `color:${l.bp ? l.color : 'var(--muted)'}` }, l.bp ? shortBp(l.bp) : '—'),
          h('small', {}, `${pct}%`)));
    })));

  // 2. Thanh sức mạnh tuyến theo OVR so với TB đội
  const ovrs = activeLines.map((l) => l.ovr);
  const minV = Math.max(60, Math.min(...ovrs, sum.avg || 100) - 10);
  const maxV = Math.max(...ovrs, sum.avg || 130) + 4;
  const span = Math.max(10, maxV - minV);
  const avgPct = sum.avg ? Math.min(96, Math.max(8, ((sum.avg - minV) / span) * 100)) : 0;

  const ovrBars = h('div', { class: 'line-ovr-list' }, ...lines.map((l) => {
    const w = l.ovr ? Math.min(100, Math.max(12, ((l.ovr - minV) / span) * 100)) : 0;
    const diff = l.ovr && sum.avg ? l.ovr - sum.avg : 0;
    const cls = !l.ovr ? 'eq' : diff > 0 ? 'up' : diff < 0 ? 'dn' : 'eq';
    const dTxt = !l.ovr ? '—' : diff > 0 ? `+${diff}` : String(diff);
    return h('div', { class: 'lo-row' },
      h('div', { class: 'lo-top' },
        h('span', { class: 'lo-name' }, h('i', { class: 'dl-dot', style: `background:${l.color}` }), l.label, h('small', {}, `(${l.count})`)),
        h('span', { class: 'lo-val num' }, h('span', {}, l.ovr ? String(l.ovr) : '—'), h('span', { class: `lo-delta ${cls}` }, dTxt))),
      h('div', { class: 'lo-track' },
        h('div', { class: 'lo-fill', style: `width:${w}%;background:${l.color}` }),
        sum.avg > 0 && h('div', { class: 'lo-avg', style: `left:${avgPct}%`, title: `TB toàn đội: ${sum.avg}` })));
  }));

  // 3. Nhận xét tự động ngắn gọn
  const topSpend = totalBp > 0 ? [...lines].sort((a, b) => b.bp - a.bp)[0] : null;
  const weakLine = activeLines.length ? [...activeLines].sort((a, b) => a.ovr - b.ovr)[0] : null;
  const insightParts = [];
  if (topSpend && topSpend.bp > 0) {
    insightParts.push(`Tuyến ${topSpend.label} chiếm ${Math.round((topSpend.bp / totalBp) * 100)}% BP (${shortBp(topSpend.bp)}).`);
  }
  if (weakLine && sum.avg) {
    const d = weakLine.ovr - sum.avg;
    insightParts.push(`Tuyến ${weakLine.label} thấp nhất (${weakLine.ovr} OVR, ${d >= 0 ? `+${d}` : d} so với TB).`);
  }

  return h('div', { class: 'intel-card grow chart-card' },
    h('div', { class: 'ic-head' }, h('span', {}, 'Phân bổ tiền BP'), h('span', { class: 'gold-tag' }, '3 tuyến')),
    donutEl,
    h('div', { class: 'ic-head', style: 'margin-top:4px' }, h('span', {}, 'Sức mạnh (OVR)'), h('span', { class: 'num' }, sum.avg ? `TB ${sum.avg}` : '—')),
    ovrBars,
    insightParts.length > 0 && h('div', { class: 'chart-insight' }, insightParts.join(' ')));
}

function renderPitchIntel(sum) {
  const box = $('#pitchIntel');
  if (!box) return;
  const curSlots = slots();
  const selSlot = selected !== null ? getSlot(selected) : null;
  const bFilled = benchSlots().filter((s) => s.player);
  const benchBp = bFilled.reduce((a, s) => a + (priceOf(s) || cachedPrice(s.player.id, s.lv) || 0), 0);

  const totalCard = h('div', { class: 'intel-value-card' },
    h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
      h('div', { class: 'iv-lbl' }, `Tổng giá đội (${sum.count}/11)`),
      h('button', { type: 'button', class: 'btn-ghost m-only', style: 'padding:0 4px;font-size:13px', onclick: closeSheet, 'aria-label': 'Đóng' }, '✕')),
    h('div', { class: 'iv-val num' }, `${shortBp(sum.price)} BP`),
    bFilled.length > 0 && h('div', { class: 'iv-sub num' }, `+ Dự bị (${bFilled.length}/${store.BENCH_SIZE}): `, h('b', {}, benchBp ? shortBp(benchBp) : '…')),
    sum.unpriced ? h('div', { class: 'iv-unp' }, `Chưa có giá ${sum.unpriced} thẻ`) : '');

  const tabsEl = h('div', { class: 'intel-tabs', role: 'tablist' },
    h('button', {
      type: 'button',
      role: 'tab',
      class: intelTab === 'list' ? 'on' : '',
      'aria-selected': String(intelTab === 'list'),
      onclick: () => { intelTab = 'list'; renderPitchIntel(lastSum ?? summary()); },
    }, 'Cầu thủ'),
    h('button', {
      type: 'button',
      role: 'tab',
      class: intelTab === 'chart' ? 'on' : '',
      'aria-selected': String(intelTab === 'chart'),
      onclick: () => { intelTab = 'chart'; renderPitchIntel(lastSum ?? summary()); },
    }, 'Phân tích'));

  const pts = points();
  const ordered = curSlots.map((sl, i) => ({ sl, i, pt: pts[i] }))
    .sort((a, b) => (a.sl.pos === 'GK') - (b.sl.pos === 'GK') || a.pt.top - b.pt.top || a.pt.left - b.pt.left);

  const mainCard = intelTab === 'chart'
    ? buildLineAnalyticsCard(curSlots, sum)
    : h('div', { class: 'intel-card grow' },
      h('div', { class: 'ic-head' }, h('span', {}, 'Cầu thủ & Giá'), h('span', {}, 'VN BP')),
      h('div', { class: 'p-price-list' }, ...ordered.map(({ sl, i }) => {
        const isSel = selected === i;
        if (!sl.player) {
          return h('button', {
            type: 'button',
            class: `pp-row empty ${isSel ? 'sel' : ''}`,
            onclick: () => select(i),
          },
          h('span', { class: 'pp-left' }, h('span', { class: 'pp-pos' }, sl.pos), h('span', { class: 'pp-name' }, 'Trống')),
          h('span', { class: 'muted' }, '—'));
        }
        const pr = priceOf(sl) || cachedPrice(sl.player.id, sl.lv) || 0;
        return h('button', {
          type: 'button',
          class: `pp-row ${isSel ? 'sel' : ''}`,
          onclick: () => select(i),
        },
        h('span', { class: 'pp-left' },
          h('span', { class: 'pp-pos' }, sl.pos),
          h('span', { class: 'pp-name' }, sl.player.short),
          h('span', { class: 'pp-lv num' }, `+${sl.lv}`)),
        h('span', { class: 'pp-bp num' }, pr ? shortBp(pr) : '…'));
      })));

  let traitsCard = null;
  if (selSlot?.player) {
    const resolved = slotTraitsWithExtra(selSlot);
    const goldCount = resolved.filter((t) => t.gold).length;
    traitsCard = h('div', { class: 'intel-card', style: 'flex-shrink:0' },
      h('div', { class: 'ic-head' },
        h('span', {}, `Chỉ số ẩn · ${selSlot.player.short}`),
        goldCount > 0 && h('span', { class: 'gold-tag' }, `★ ${goldCount}`)),
      resolved.length
        ? h('div', { class: 'trait-list' }, ...resolved.map((t) => h('span', {
          class: `trait-pill ${t.gold ? 'gold' : ''}`,
        },
        t.icon && h('img', { src: api.img(t.icon), alt: '' }),
        h('span', {}, t.isExtra ? `${t.name} (+11)` : t.name))))
        : h('p', { class: 'muted' }, selSlot.traits == null ? 'Đang tải…' : 'Không có chỉ số ẩn.'));
  }

  box.replaceChildren(...[totalCard, tabsEl, mainCard, traitsCard].filter(Boolean));
}

/* ---------- Khay cầu thủ dự bị trượt nổi (Overlay, không chiếm chiều cao sân) ---------- */
function renderBench(sum) {
  const strip = $('#benchStrip');
  if (!strip) return;
  const list = benchSlots();
  const filled = list.filter((s) => s.player);
  const count = filled.length;
  const benchBp = filled.reduce((a, s) => a + (priceOf(s) || cachedPrice(s.player.id, s.lv) || 0), 0);
  strip.classList.toggle('open', benchOpen);

  const head = h('div', { class: 'bench-head' },
    h('div', { class: 'bench-title-row' },
      h('b', {}, `Cầu thủ dự bị (${count}/${store.BENCH_SIZE})`),
      benchBp > 0 && h('span', { class: 'bench-bp-tag num' }, shortBp(benchBp)),
      h('span', { class: 'bench-note d-only' }, 'Không tính lương · Kéo thả vào sân để đổi chỗ')),
    h('button', {
      type: 'button',
      class: 'bench-toggle',
      onclick: () => {
        benchOpen = false;
        strip.classList.remove('open');
        renderTcDock(lastSum ?? summary());
        applyTcHighlight();
      },
    }, 'Đóng ▾'));

  const grid = h('div', { class: 'bench-slots' }, ...list.map((s, bi) => {
    const idx = BENCH_OFFSET + bi;
    const isSel = selected === idx;
    if (!s.player) {
      return h('button', {
        type: 'button',
        class: `bench-slot empty ${isSel ? 'sel' : ''}`,
        'data-i': String(idx),
        title: `Thêm cầu thủ dự bị #${bi + 1}`,
        onclick: () => select(idx),
      }, h('span', { class: 'bs-plus' }, '+'), h('span', { class: 'bs-lbl' }, `SUB ${bi + 1}`));
    }
    const p = s.player;
    const pos = primaryPos(p);
    const o = slotOvrAt(idx, sum);
    const pr = priceOf(s) || cachedPrice(p.id, s.lv) || 0;
    const sc = seasons.get(p.class_id);
    return h('button', {
      type: 'button',
      class: `bench-slot filled ${isSel ? 'sel' : ''}`,
      'data-i': String(idx),
      title: `${p.name} (+${s.lv}) · Kéo lên sân để đổi chỗ với đá chính`,
      onpointerdown: (e) => startDrag(e, idx),
      onclick: (e) => { if (e.detail === 0) select(idx); },
    },
    p.thumb && h('img', { class: 'bs-thumb', src: api.img(p.thumb), alt: '' }),
    h('div', { class: 'bs-meta' },
      h('div', { class: 'bs-r1' },
        h('span', { class: 'bs-pos' }, pos),
        h('b', { class: 'bs-ovr num' }, String(o?.total ?? p.ovr)),
        h('span', { class: `bs-lv num ${lvClass(s.lv)}` }, `+${s.lv}`)),
      h('div', { class: 'bs-name' }, p.short),
      h('div', { class: 'bs-r3 num' },
        sc?.thumb && h('img', { class: 'bs-simg', src: api.img(sc.thumb), alt: '' }),
        h('span', { class: 'bs-bp' }, pr ? shortBp(pr) : '…'))));
  }));

  strip.replaceChildren(head, grid);
}

// nhấn = chọn, kéo = đổi chỗ hai ô (hỗ trợ cả 11 đá chính ↔ 7 dự bị)
function startDrag(e, from) {
  if (e.button !== 0) return;
  const start = { x: e.clientX, y: e.clientY };
  let ghost = null, over = null;
  const fromSlot = getSlot(from);
  const fromEl = isBenchIdx(from) ? $(`.bench-slot[data-i="${from}"]`) : slotEls[from];
  const target = (ev) => document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.slot, .bench-slot');
  const move = (ev) => {
    if (!ghost) {
      if (!fromSlot?.player || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      ghost = h('div', { class: 'ghost' }, fromSlot.player.short);
      document.body.append(ghost);
      fromEl?.classList.add('dragging');
    }
    ghost.style.left = `${ev.clientX}px`;
    ghost.style.top = `${ev.clientY}px`;
    over?.classList.remove('over');
    over = target(ev);
    if (over && Number(over.dataset.i) !== from) over.classList.add('over');
  };
  const end = (ev) => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    ghost?.remove();
    fromEl?.classList.remove('dragging');
    over?.classList.remove('over');
    if (ev.type === 'pointercancel') return;
    if (!ghost) return select(from);
    const to = target(ev);
    if (!to) return;
    const j = Number(to.dataset.i);
    if (Number.isNaN(j) || j === from) return;
    change(() => {
      const a = getSlot(from), b = getSlot(j);
      setSlot(from, b);
      setSlot(j, a);
    });
    selected = j;
    commit();
    renderPanel();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}

/* ---------- Inline Top HUD (#stats) ---------- */
function renderStats(sum) {
  const over = sum.salary > boot.salaryCap;
  const pct = Math.min(100, (sum.salary / boot.salaryCap) * 100);
  const lineBox = (cls, label, v) => h('span', { class: cls },
    h('small', {}, label), h('b', {}, v ? String(v) : '—'));
  $('#stats').replaceChildren(
    h('div', { class: 'th-ovr' },
      h('b', { class: 'num' }, sum.avg ? String(sum.avg) : '—'),
      h('small', { class: 'num' }, `OVR (${sum.count}/11)`)),
    h('div', { class: 'th-lines num' },
      lineBox('fw', 'C', sum.fw),
      lineBox('mf', 'G', sum.mf),
      lineBox('df', 'T', sum.df)),
    h('div', { class: 'th-sal' },
      h('div', { class: `th-sal-row num ${over ? 'over' : ''}` },
        h('span', {}, 'Lương'),
        h('span', {}, `${sum.salary}/${boot.salaryCap}`)),
      h('div', { class: `bar ${over ? 'bad' : ''}` }, h('i', { style: `width:${pct}%` }))),
    h('button', {
      type: 'button',
      class: 'th-bp-btn m-only num',
      title: 'Xem danh sách cầu thủ & giá tiền',
      onclick: () => ($('#pitchIntel').classList.contains('mob-open') ? closeSheet() : openIntelSheet()),
    }, `${shortBp(sum.price)} ▾`));
}

function render() {
  const sum = summary();
  lastSum = sum;
  renderStats(sum);
  renderPitch(sum);
  renderPitchIntel(sum);
  renderBench(sum);
  renderTcDock(sum);
  applyTcHighlight();
  renderEditor(sum);
  $('#undoBtn').disabled = !undoStack.size;
  $('#formation').value = formation().key;
  $('#squads').replaceChildren(...data.squads.map((s) => h('option', { value: s.id }, s.name)));
  $('#squads').value = squad().id;
  if (document.activeElement !== $('#squadName')) $('#squadName').value = squad().name;
  if (document.activeElement !== $('#mobSquadName')) $('#mobSquadName').value = squad().name;
}

/* ---------- cache giá cho mùa thẻ & cấp thẻ (+1 → +13) ---------- */
const priceTried = new Map();
const priceInFlight = new Set();

function cachedPrice(playerId, grade, marketFallback = null) {
  const key = `${playerId}:${grade}`;
  if (priceTried.has(key)) return priceTried.get(key);
  if (marketFallback && marketFallback.grade === grade && marketFallback.price > 0) {
    priceTried.set(key, marketFallback.price);
    return marketFallback.price;
  }
  return null;
}

const PRICE_BATCH = 15; // nguồn từ chối nếu một lần hỏi quá 15 thẻ

async function fetchBatchPrices(reqs) {
  const ask = reqs.filter((r) => !priceTried.has(r.key) && !priceInFlight.has(r.key));
  if (!ask.length) return;
  ask.forEach((r) => priceInFlight.add(r.key));
  try {
    const { items = [] } = await api.prices(ask.map((r, idx) => ({
      slotKey: String(idx),
      fo4sId: r.p.id < 999e6 ? r.p.id : null,
      spid: r.p.spid,
      name: r.p.short || r.p.name_sort || r.p.name,
      classId: r.p.class_id,
      seasonName: seasons.get(r.p.class_id)?.name ?? null,
      grade: r.grade,
    })));
    ask.forEach((r) => priceTried.set(r.key, 0));
    for (const item of items) {
      const r = ask[Number(item.slotKey)];
      if (r && item.price > 0) priceTried.set(r.key, item.price);
    }
    const cur = selected !== null ? getSlot(selected) : null;
    if (cur?.player) {
      const hit = priceTried.get(`${cur.player.id}:${cur.lv}`);
      if (hit > 0 && !priceOf(cur)) {
        cur.price = { grade: cur.lv, value: hit };
        store.save(data);
        render();
        return;
      }
    }
    renderEditor();
  } catch { /* bỏ qua */ } finally {
    ask.forEach((r) => priceInFlight.delete(r.key));
  }
}

function prefetchGradePrices(player) {
  const reqs = [];
  for (let g = 1; g <= MAX_LEVEL; g++) reqs.push({ key: `${player.id}:${g}`, p: player, grade: g });
  fetchBatchPrices(reqs);
}

function prefetchVersionPrices(list, grade) {
  fetchBatchPrices(list.slice(0, PRICE_BATCH).map((p) => ({ key: `${p.id}:${grade}`, p, grade })));
}

/* ---------- các mùa thẻ của một cầu thủ ---------- */
const versionCache = new Map();
const personKey = (p) => (p.profile_id ? `id:${p.profile_id}` : `name:${p.name}`);

function loadVersions(player) {
  const key = personKey(player);
  if (!versionCache.has(key)) {
    versionCache.set(key, { status: 'loading' });
    searchPerson(personOf(player), { sort: 'ovr-desc' }).then((list) => {
      versionCache.set(key, { status: 'ok', list });
    }).catch(() => versionCache.set(key, { status: 'error' })).finally(() => renderEditor());
  }
  return versionCache.get(key);
}

function versionPicker(current, lv) {
  const state = loadVersions(current);
  const seasonName = (p) => seasons.get(p.class_id)?.name ?? 'Không rõ mùa';
  const nameEl = h('span', { class: 'season-name' }, seasonName(current));
  const show = (p) => { nameEl.textContent = seasonName(p); };
  const title = h('h3', {},
    h('span', {}, state.list ? `Mùa thẻ (${state.list.length})` : 'Mùa thẻ'),
    nameEl);
  if (state.status === 'loading') return [title, h('div', { class: 'skeleton' })];
  if (state.status === 'error') {
    return [title, h('button', { type: 'button', onclick: () => { versionCache.delete(personKey(current)); renderEditor(); } },
      'Không tải được, thử lại')];
  }
  prefetchVersionPrices(state.list, lv);
  return [title, h('div', { class: 'season-quick', role: 'group', 'aria-label': 'Đổi mùa thẻ' }, state.list.map((p) => {
    const season = seasons.get(p.class_id);
    const on = p.id === current.id;
    const pr = cachedPrice(p.id, lv, p.vn_market);
    const label = `${seasonName(p)} · OVR ${p.ovr} · ${p.pay} lương${pr > 0 ? ` · ${formatBp(pr)} BP` : ''}`;
    return h('button', {
      type: 'button',
      class: on ? 'on' : '',
      'aria-pressed': String(on),
      'aria-label': label,
      onclick: () => { if (!on) addPlayer(p); },
      onmouseenter: () => show(p),
      onfocus: () => show(p),
      onmouseleave: () => show(current),
      onblur: () => show(current),
    },
    season?.thumb ? h('img', { src: api.img(season.thumb), alt: '' }) : h('i', {}, '?'),
    h('b', { class: 'num' }, String(p.ovr)));
  }))];
}

/* ---------- cột phải (Chuyên biệt Thẻ & Nâng cấp) ---------- */
function select(i) {
  selected = i;
  render();
  renderPanel();
  if (!getSlot(i)?.player) {
    closeSheet();
    openScoutModal();
  } else if (isMobile()) {
    openSheet();
  }
}

const closeBtn = () => h('button', { type: 'button', class: 'btn-ghost m-only sheet-close', onclick: closeSheet, 'aria-label': 'Đóng' }, '✕');

function renderPanel() {
  const panel = $('#panel');
  if (selected === null) {
    panel.replaceChildren(
      h('div', { class: 'sheet-handle' }),
      h('div', { class: 'panel-empty' },
        h('h2', {}, 'Chọn một vị trí trên sân'),
        h('p', { class: 'muted' }, 'Bấm vào cầu thủ để nâng cấp, hoặc bấm ô trống (+) để mở bảng Scout 2 cột. Kéo thả để đổi chỗ giữa sân và dự bị.')));
    return;
  }
  const s = getSlot(selected);
  const posLbl = isBenchIdx(selected) ? `Dự bị #${selected - BENCH_OFFSET + 1}` : slotPos(selected);
  if (!s?.player) {
    panel.replaceChildren(
      h('div', { class: 'sheet-handle' }),
      closeBtn(),
      h('div', { class: 'panel-empty' },
        h('p', { class: 'muted' }, `${posLbl} chưa có cầu thủ.`),
        h('button', { type: 'button', class: 'primary', onclick: () => { closeSheet(); openScoutModal(); } }, `+ Tìm cầu thủ cho ${posLbl}`)));
    return;
  }

  panel.replaceChildren(
    h('div', { class: 'sheet-handle' }),
    closeBtn(),
    h('div', { class: 'insp-body' }, h('div', { id: 'editor' })));
  renderEditor();
}

function renderEditor(sum = lastSum ?? summary()) {
  const box = $('#editor');
  if (!box) return;
  const raw = selected === null ? null : getSlot(selected);
  if (!raw?.player) return box.replaceChildren();
  const s = { ...raw, pos: slotPos(selected) };

  const o = slotOvrAt(selected, sum);
  const curPrice = priceOf(s) || cachedPrice(s.player.id, s.lv) || 0;
  prefetchGradePrices(s.player);
  if (s.traits == null || !s.specs?.height) backfillSlotTraits(selected);

  const set = (patch) => {
    const target = getSlot(selected);
    if (Object.entries(patch).every(([k, v]) => target[k] === v)) return;
    change(() => {
      Object.assign(target, patch);
      if (patch.lv) {
        const hit = priceTried.get(`${target.player.id}:${patch.lv}`);
        if (hit > 0) target.price = { grade: patch.lv, value: hit };
      }
    });
    commit();
  };

  const gradeChips = h('div', { class: 'chips lv-grid', role: 'group', 'aria-label': 'Cấp thẻ' },
    Array.from({ length: MAX_LEVEL }, (_, k) => k + 1).map((n) => {
      const pr = cachedPrice(s.player.id, n);
      return h('button', {
        type: 'button',
        class: `num ${chipTier(n)} ${n === s.lv ? 'on' : ''}`,
        'aria-pressed': String(n === s.lv),
        title: `+${n}${pr > 0 ? ` · ${formatBp(pr)} BP` : ''}`,
        onclick: () => set({ lv: n }),
      },
      h('span', {}, `+${n}`),
      h('span', { class: 'gp' }, pr === null ? '…' : shortBp(pr)));
    }));

  const coachChips = h('div', { class: 'chips coach-grid', role: 'group', 'aria-label': 'Cấp huấn luyện viên' },
    [1, 2, 3, 4, 5].map((n) => h('button', {
      type: 'button',
      class: `num ${n === s.coach ? 'on' : ''}`,
      'aria-pressed': String(n === s.coach),
      onclick: () => set({ coach: n }),
    }, String(n))));

  const extraGoldSection = s.lv >= 11 ? [
    h('h3', {},
      h('span', {}, 'Chỉ số ẩn vàng thêm (+11)'),
      h('span', { class: 'gold-tag' }, s.extraGoldTrait || 'Chưa chọn')),
    h('div', { class: 'gt-picker', role: 'group', 'aria-label': 'Chọn chỉ số ẩn vàng thêm' },
      h('button', {
        type: 'button',
        class: !s.extraGoldTrait ? 'on' : '',
        title: 'Không chọn',
        onclick: () => set({ extraGoldTrait: null }),
      }, '—'),
      ...goldTraitList.map((g) => h('button', {
        type: 'button',
        class: s.extraGoldTrait === g.name ? 'on' : '',
        title: g.name,
        onclick: () => set({ extraGoldTrait: g.name }),
      }, g.icon ? h('img', { src: api.img(g.icon), alt: g.name }) : '★'))),
  ] : [];

  // Chân thuận + Sao kỹ thuật (luôn hiện đủ 6 sao) + Workrate
  const sp = s.specs;
  const baseSkill = sp?.skill || 0;
  const effSkill = effectiveSkill(baseSkill, s.lv);
  const starsEl = baseSkill ? h('span', {
    class: 'stars',
    title: `Kỹ thuật: ${effSkill}/6★ (gốc ${baseSkill}★${effSkill > baseSkill ? `, +${effSkill - baseSkill}★ từ +${s.lv}` : ''})`,
  }, ...Array.from({ length: 6 }, (_, idx) => {
    const n = idx + 1;
    const cls = n <= baseSkill ? 'st-on' : n <= effSkill ? 'st-bonus' : 'st-off';
    return h('span', { class: cls }, '★');
  })) : h('span', { class: 'muted' }, '…');

  const feetEl = sp?.lf && sp?.rf ? h('span', {
    class: 'feet num',
    title: `Chân trái ${sp.lf} · Chân phải ${sp.rf}`,
  },
  h('span', { class: `foot-badge l ${sp.mainFoot === 'l' ? 'main' : ''}` }, String(sp.lf)),
  h('span', { class: `foot-badge r ${sp.mainFoot === 'r' ? 'main' : ''}` }, String(sp.rf))) : '';

  const physParts = [];
  if (sp?.height) physParts.push(h('span', {}, `${sp.height}cm`));
  if (sp?.weight) physParts.push(h('span', {}, `${sp.weight}kg`));
  if (sp?.build) {
    const isSpec = sp.buildSpecial || SPECIAL_BUILD_RE.test(sp.build);
    physParts.push(h('span', { class: `bld ${isSpec ? 'special' : ''}` }, sp.build));
  }
  const physNodes = [];
  physParts.forEach((node, idx) => {
    if (idx > 0) physNodes.push(h('span', { class: 'sep' }, '·'));
    physNodes.push(node);
  });
  const physEl = physNodes.length
    ? h('div', { class: 'phys-row num' }, ...physNodes)
    : h('div', { class: 'phys-row muted' }, 'Đang tải thể hình…');

  const resolvedTraits = slotTraitsWithExtra(s);
  const goldCount = resolvedTraits.filter((t) => t.gold).length;

  const seasonScroll = box.querySelector('.season-quick')?.scrollTop ?? 0;
  box.replaceChildren(
    h('div', { class: 'hero-card-row' },
      h('div', { class: 'hero-card-wrap' }, buildCardEl(s, o.total, o.natural, 'hero')),
      h('div', { class: 'hero-meta' },
        h('h2', {}, s.player.name),
        !o.natural && h('p', { class: 'warn' }, '⚠ Đang đá trái vị trí'),
        h('div', { class: 'hero-specs' },
          h('div', { class: 'foot-skill-row' }, feetEl, starsEl),
          physEl))),
    ...versionPicker(s.player, s.lv),
    h('h3', {},
      h('span', {}, 'Cấp thẻ'),
      h('span', { class: 'gold-tag num' }, `+${s.lv}${curPrice ? ` · ${shortBp(curPrice)}` : ''}`)),
    gradeChips,
    ...extraGoldSection,
    h('h3', {}, h('span', {}, 'Cấp HLV'), h('span', { class: 'num' }, `Lv.${s.coach}`)),
    coachChips,
    h('div', { class: 'mob-traits-block' },
      h('h3', {},
        h('span', {}, `Chỉ số ẩn${resolvedTraits.length ? ` (${resolvedTraits.length})` : ''}`),
        goldCount > 0 && h('span', { class: 'gold-tag' }, `★ ${goldCount} vàng`)),
      resolvedTraits.length
        ? h('div', { class: 'trait-list' }, ...resolvedTraits.map((t) => h('span', {
          class: `trait-pill ${t.gold ? 'gold' : ''}`,
        },
        t.icon && h('img', { src: api.img(t.icon), alt: '' }),
        h('span', {}, t.isExtra ? `${t.name} (+11)` : t.name))))
        : h('p', { class: 'muted' }, s.traits == null ? 'Đang tải chỉ số ẩn…' : 'Không có chỉ số ẩn.')),
    h('div', { class: 'insp-actions' },
      h('button', { type: 'button', class: 'primary', onclick: () => { closeSheet(); openScoutModal(); } }, 'Đổi cầu thủ'),
      h('button', { type: 'button', class: 'btn-danger', onclick: () => {
        const name = getSlot(selected).player.short;
        change(() => setSlot(selected, store.emptySlot()));
        closeSheet();
        commit();
        renderPanel();
        undoToast(`Đã bỏ ${name} khỏi đội`);
      } }, 'Bỏ khỏi đội')));
  const grid = box.querySelector('.season-quick');
  if (grid) grid.scrollTop = seasonScroll;
}

/* ---------- Modal Scout 2 cột + Đổi mùa + Gợi ý chọn nhanh ---------- */
function openScoutModal() {
  if (selected === null) return;
  const onBench = isBenchIdx(selected);
  const pos = onBench ? 'SUB' : formation().positions[selected];
  $('#smPosTag').textContent = pos;
  filters.q = '';
  filters.person = null;
  filters.pos = []; // luôn mở với mọi vị trí, người dùng tự bấm nếu muốn lọc
  filters.classIds = '';
  mobFilterOpen = false;
  renderScoutFilters();
  runSearch();
  const dlg = $('#scoutModal');
  if (!dlg.open) dlg.showModal();
  setTimeout(() => $('#smQ')?.focus(), 40);
}

/* ---------- lọc lương & giá ---------- */
// lương còn lại cho ô đang chọn; null với ô dự bị (không tính lương)
function remainingPay() {
  if (selected === null || isBenchIdx(selected)) return null;
  return boot.salaryCap - squad().slots.reduce((a, s, i) => a + (i !== selected ? s.player?.pay || 0 : 0), 0);
}
// null = đội đã hết lương, không có gì để tìm
function moneyParams() {
  const out = {};
  let payMax = filters.payMax ? Number(filters.payMax) : null;
  const left = filters.fitPay ? remainingPay() : null;
  if (left !== null) {
    if (left <= 0) return null;
    payMax = payMax === null ? left : Math.min(payMax, left);
  }
  if (payMax !== null) out.payMax = payMax;
  if (filters.priceMax) out.priceMax = Math.round(filters.priceMax * 1e9);
  return out;
}
const noPayMsg = () => `Đã hết lương cho vị trí này (còn ${remainingPay()}). Tắt "Vừa lương còn lại" hoặc đổi bớt cầu thủ khác.`;

function renderScoutFilters() {
  const box = $('#smFilters');
  const mob = isMobile();
  let timer, sugTimer;

  const triggerSearch = () => { clearTimeout(timer); timer = setTimeout(runSearch, 220); };
  const triggerSuggest = () => { clearTimeout(sugTimer); sugTimer = setTimeout(runSuggestions, 180); };

  const qInput = h('input', {
    id: 'smQ',
    type: 'search',
    placeholder: 'Gõ tên cầu thủ (vd: ronal, yamal)…',
    'aria-label': 'Tên cầu thủ',
    autocomplete: 'off',
    value: filters.q,
    oninput: (e) => { filters.q = e.target.value; filters.person = null; triggerSuggest(); triggerSearch(); },
    onblur: () => { sugBox.hidden = true; }, // gợi ý nổi đè lên bộ lọc giá/lương bên dưới
  });
  // giữ focus ở ô tên khi bấm vào gợi ý
  const sugBox = h('div', { id: 'smSug', class: 'suggest-box', hidden: true, onpointerdown: (e) => e.preventDefault(),
    onmousedown: (e) => e.preventDefault() });

  const searchBar = h('div', { class: 'sm-search-bar' },
    h('div', { class: 'search-wrap' }, qInput, sugBox),
    mob && h('button', {
      type: 'button',
      class: 'btn-cut',
      style: 'white-space:nowrap',
      onclick: () => { mobFilterOpen = !mobFilterOpen; renderScoutFilters(); },
    }, mobFilterOpen ? 'Ẩn lọc ▲' : 'Bộ lọc'));

  const posStrip = h('div', {},
    h('div', { class: 'sm-sec-head' },
      h('span', {}, 'Vị trí (chọn được nhiều)'),
      h('button', {
        type: 'button',
        class: 'btn-ghost',
        style: `font-size:11px;color:${!filters.pos.length ? 'var(--accent)' : 'var(--muted)'}`,
        onclick: () => { filters.pos = []; renderScoutFilters(); runSearch(); },
      }, 'Mọi vị trí')),
    h('div', { class: 'pos-strip' }, ...ALL_POS.map(([key, label, line]) => h('button', {
      type: 'button',
      class: `pos-btn l-${line} ${filters.pos.includes(key) ? 'on' : ''}`,
      'aria-pressed': String(filters.pos.includes(key)),
      onclick: () => {
        filters.pos = filters.pos.includes(key) ? filters.pos.filter((k) => k !== key) : [...filters.pos, key];
        renderScoutFilters();
        runSearch();
      },
    }, label))));

  const seasonFind = h('input', { type: 'search', placeholder: 'Tìm mùa thẻ…', 'aria-label': 'Tìm mùa thẻ' });
  const seasonGrid = h('div', { class: 'seasonGrid', role: 'group', 'aria-label': 'Mùa thẻ' });
  const drawSeasons = () => {
    const q = seasonFind.value.trim().toLowerCase();
    const list = boot.seasons.filter((s) => s.name.toLowerCase().includes(q));
    seasonGrid.replaceChildren(...(q ? [] : [null]).concat(list).map((s) => {
      const id = s ? String(s.id) : '';
      const on = filters.classIds === id;
      return h('button', {
        type: 'button',
        class: on ? 'on' : '',
        title: s?.name ?? 'Tất cả mùa thẻ',
        onclick: () => { filters.classIds = id; drawSeasons(); runSearch(); },
      },
      s?.thumb ? h('img', { src: api.img(s.thumb), alt: '', loading: 'lazy' }) : h('i', {}, s ? '?' : '∗'),
      h('span', {}, s?.name ?? 'Tất cả'));
    }));
    if (!seasonGrid.childElementCount) seasonGrid.append(h('p', { class: 'muted' }, 'Không có mùa khớp.'));
  };
  seasonFind.oninput = drawSeasons;
  drawSeasons();

  const seasonPanel = h('div', { class: 'season-panel' },
    h('div', { class: 'sm-sec-head' },
      h('span', {}, 'Mùa thẻ'),
      filters.classIds && h('button', {
        type: 'button',
        class: 'btn-ghost',
        style: 'font-size:11px;color:var(--accent)',
        onclick: () => { filters.classIds = ''; drawSeasons(); runSearch(); },
      }, 'Bỏ chọn')),
    seasonFind,
    seasonGrid);

  const nationSel = h('select', {
    'aria-label': 'Quốc gia',
    onchange: (e) => { filters.nation = e.target.value; runSearch(); },
  },
  h('option', { value: '' }, 'Quốc gia: Tất cả'),
  ...(boot.nations ?? []).map((n) => h('option', { value: String(n.id) }, n.name)));
  nationSel.value = filters.nation;

  const leagueSel = h('select', {
    'aria-label': 'Giải đấu',
    onchange: (e) => {
      filters.league = e.target.value;
      if (filters.league && filters.club) {
        const valid = (boot.clubs ?? []).some((c) => String(c.id) === filters.club && String(c.leagueId) === filters.league);
        if (!valid) filters.club = '';
      }
      renderScoutFilters();
      runSearch();
    },
  },
  h('option', { value: '' }, 'Giải đấu: Tất cả'),
  ...(boot.leagues ?? []).map((l) => h('option', { value: String(l.id) }, l.name)));
  leagueSel.value = filters.league;

  const clubList = filters.league
    ? (boot.clubs ?? []).filter((c) => String(c.leagueId) === filters.league)
    : (boot.clubs ?? []);
  const pickedClubObj = filters.club ? (boot.clubs ?? []).find((c) => String(c.id) === filters.club) : null;
  const clubInput = h('input', {
    type: 'search',
    placeholder: 'Gõ tìm CLB (vd: milan, real, chelsea)…',
    'aria-label': 'Tìm câu lạc bộ',
    autocomplete: 'off',
  });
  const clubDrop = h('div', { class: 'club-drop', hidden: true });
  const drawClubDrop = () => {
    const t = clubInput.value.trim().toLowerCase();
    const matched = clubList.filter((c) => !t || c.name.toLowerCase().includes(t)).slice(0, 20);
    clubDrop.replaceChildren(...(matched.length
      ? matched.map((c) => h('button', {
        type: 'button',
        class: 'club-opt',
        onclick: () => { filters.club = String(c.id); clubDrop.hidden = true; renderScoutFilters(); runSearch(); },
      }, h('span', {}, c.name)))
      : [h('div', { class: 'muted', style: 'padding:8px' }, 'Không thấy CLB khớp.')]));
  };
  clubInput.onfocus = () => { drawClubDrop(); clubDrop.hidden = false; };
  clubInput.oninput = () => { drawClubDrop(); clubDrop.hidden = false; };
  clubInput.onblur = () => { setTimeout(() => { clubDrop.hidden = true; }, 160); };

  const clubWrap = h('div', { class: 'club-wrap' }, clubInput, clubDrop);
  const clubChip = pickedClubObj && h('span', { class: 'club-chip' },
    `CLB: ${pickedClubObj.name}`,
    h('button', { type: 'button', title: 'Bỏ lọc CLB', onclick: () => { filters.club = ''; renderScoutFilters(); runSearch(); } }, '✕'));

  const tcFilterBox = h('div', { class: 'tc-filter-box' },
    h('div', { class: 'sm-sec-head', style: 'margin-bottom:0' }, h('span', {}, 'Quốc gia · Giải đấu · Câu lạc bộ')),
    h('div', { class: 'filter-row2' }, nationSel, leagueSel, clubWrap),
    clubChip);

  const sortSel = h('select', {
    class: 'sm-sort',
    'aria-label': 'Sắp xếp',
    onchange: (e) => { filters.sort = e.target.value; runSearch(); },
  }, ...[
    ['ovr-desc', 'Sắp xếp: OVR cao → thấp'],
    ['usage-desc', 'Sắp xếp: Dùng nhiều'],
    ['price-asc', 'Sắp xếp: Giá thấp → cao'],
    ['price-desc', 'Sắp xếp: Giá cao → thấp'],
    ['pay-asc', 'Sắp xếp: Lương thấp → cao'],
  ].map(([v, t]) => h('option', { value: v }, t)));
  sortSel.value = filters.sort;

  const left = remainingPay();
  const moneyBox = h('div', { class: 'money-box' },
    h('div', { class: 'filter-row2' },
      h('input', { type: 'number', min: 0, step: 0.1, placeholder: 'Giá tối đa (b)', 'aria-label': 'Giá tối đa (b BP)', value: filters.priceMax,
        oninput: (e) => { filters.priceMax = e.target.value; triggerSearch(); } }),
      h('input', { type: 'number', min: 1, placeholder: 'Lương tối đa', 'aria-label': 'Lương tối đa', value: filters.payMax,
        oninput: (e) => { filters.payMax = e.target.value; triggerSearch(); } })),
    left !== null && h('label', { class: 'fit-pay' },
      h('input', { type: 'checkbox', role: 'switch', checked: filters.fitPay,
        onchange: (e) => { filters.fitPay = e.target.checked; renderScoutFilters(); runSearch(); } }),
      h('span', {}, 'Vừa lương còn lại ', h('b', { class: `num ${left <= 0 ? 'bad' : ''}` }, `(${left})`))),
    h('p', { class: 'money-note' }, 'Lọc theo giá thị trường nguồn trả về (cấp thẻ có thể khác +1); cầu thủ chưa có giá vẫn hiện.'));

  const resetBtn = h('button', {
    type: 'button',
    class: 'btn-cut',
    onclick: resetFilters,
  }, '↺ Đặt lại bộ lọc');

  const collapsible = h('div', { class: 'sm-collapsible', hidden: mob && !mobFilterOpen },
    moneyBox, posStrip, sortSel, tcFilterBox, seasonPanel, resetBtn);

  box.replaceChildren(searchBar, collapsible);
}

function resetFilters() {
  Object.assign(filters, { q: '', person: null, pos: [], classIds: '', nation: '', league: '', club: '', sort: 'ovr-desc', payMax: '', priceMax: '', fitPay: false });
  renderScoutFilters();
  runSearch();
}

const posLabel = () => filters.pos.map((k) => k.toUpperCase()).join(', ') || 'Mọi vị trí';

// không có kết quả: liệt kê lọc đang bật, vì bảng lọc trên mobile thường đang đóng
function emptyResult() {
  const nameOf = (list, id) => (list ?? []).find((x) => String(x.id) === id)?.name ?? id;
  const active = [
    filters.q.trim() && `Tên: ${filters.q.trim()}`,
    filters.pos.length && `Vị trí: ${posLabel()}`,
    filters.classIds && `Mùa: ${nameOf(boot.seasons, filters.classIds)}`,
    filters.nation && `Quốc gia: ${nameOf(boot.nations, filters.nation)}`,
    filters.league && `Giải: ${nameOf(boot.leagues, filters.league)}`,
    filters.club && `CLB: ${nameOf(boot.clubs, filters.club)}`,
    filters.priceMax && `Giá ≤ ${filters.priceMax}b`,
    filters.payMax && `Lương ≤ ${filters.payMax}`,
    filters.fitPay && 'Vừa lương còn lại',
  ].filter(Boolean);
  return h('div', { class: 'sm-empty', style: 'text-align:center' },
    h('p', { class: 'muted' }, 'Không có cầu thủ khớp bộ lọc.'),
    active.length > 0 && h('p', { class: 'muted' }, `Đang lọc — ${active.join(' · ')}`),
    h('button', { type: 'button', class: 'btn-cut', onclick: resetFilters }, '↺ Đặt lại bộ lọc'));
}

async function runSuggestions() {
  const sugBox = $('#smSug');
  if (!sugBox) return;
  const q = filters.q.trim();
  suggestAbort?.abort();
  const money = moneyParams();
  if (q.length < 2 || !money) { sugBox.hidden = true; return; }
  suggestAbort = new AbortController();
  try {
    const players = await searchAll({ q, sort: 'ovr-desc', ...money }, suggestAbort.signal);
    const unique = [];
    for (const p of sortPlayers(players, 'ovr-desc')) {
      if (!unique.some((u) => samePerson(u, p))) unique.push(p);
      if (unique.length >= 6) break;
    }
    if (!unique.length || filters.q.trim() !== q || document.activeElement?.id !== 'smQ') { sugBox.hidden = true; return; }
    sugBox.hidden = false;
    sugBox.replaceChildren(
      h('div', { class: 'suggest-head' }, `Chọn cầu thủ để xem các mùa${Object.keys(money).length ? ' · theo lọc giá/lương' : ''}`),
      ...unique.map((p) => {
        const label = p.name_sort || p.name;
        // nhiều người trùng tên: thêm quốc tịch để phân biệt
        const nation = (boot.nations ?? []).find((n) => String(n.id) === String(p.nation_id))?.name;
        const sub = [p.name !== label && p.name, nation].filter(Boolean).join(' · ');
        return h('button', {
          type: 'button',
          class: 'suggest-item',
          onclick: () => pickPerson(p),
        },
        h('span', { class: 'sug-l' },
          p.thumb && h('img', { src: api.img(p.thumb), alt: '' }),
          h('span', { class: 'sug-n' }, h('b', {}, label), ' ', h('small', { class: 'muted' }, sub ? `· ${sub}` : ''))),
        h('small', { class: 'muted num', style: 'white-space:nowrap' }, `cao nhất ${p.ovr}`));
      }));
  } catch (err) {
    if (err.name !== 'AbortError') sugBox.hidden = true;
  }
}

// chọn một người từ gợi ý: bỏ các lọc đang che bớt mùa thẻ, giữ lọc giá/lương
function pickPerson(p) {
  Object.assign(filters, { person: personOf(p), q: p.name, pos: [], classIds: '', nation: '', league: '', club: '' });
  renderScoutFilters();
  runSearch();
}

// đọc nhiều trang một lượt; tên quá chung chung (vd: "de") thì chỉ lấy `maxPages` trang đầu
async function searchAll(params, signal, maxPages = 5) {
  const get = (page) => api.search({ ...params, limit: 100, page }, signal);
  const first = await get(1);
  const pages = Math.min(first.totalPages ?? 1, maxPages);
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => get(i + 2)));
  const players = [first, ...rest].flatMap((r) => r.players ?? []);
  // `total` là số khớp ở nguồn, có thể lớn hơn số đã đọc
  return Object.assign(players, { total: first.total ?? players.length });
}

// nguồn không lọc được theo người: tìm theo tên rồi lọc lại
async function searchPerson(person, params, signal) {
  const all = await searchAll({ ...params, q: person.name }, signal);
  return sortPlayers(all.filter((p) => samePerson(person, p)), params.sort);
}

async function runSearch() {
  const box = $('#smResults');
  const countEl = $('#smCount');
  if (!box || selected === null) return;
  searchAbort?.abort();
  const money = moneyParams();
  if (!money) {
    if (countEl) countEl.textContent = 'Hết lương';
    box.replaceChildren(h('p', { class: 'warn sm-empty' }, noPayMsg()));
    return;
  }
  searchAbort = new AbortController();
  const params = { limit: SEARCH_PAGE, sort: filters.sort, ...money };
  if (filters.q.trim()) params.q = filters.q.trim();
  if (filters.classIds) params.classIds = filters.classIds;
  if (filters.nation) params.nation = filters.nation;
  if (filters.league) params.league = filters.league;
  if (filters.club) params.club = filters.club;
  if (filters.pos.length) params.positions = filters.pos.join(','); // nguồn trả cầu thủ khớp BẤT KỲ vị trí nào
  box.replaceChildren(...Array.from({ length: 6 }, () => h('div', { class: 'skeleton' })));
  const { person } = filters;
  const { signal } = searchAbort;
  const posLbl = posLabel();
  try {
    let total = 0;
    let loaded = null; // số kết quả đã tải sẵn khi tìm theo tên/người
    let nextPage; // trả { players, done }
    if (person || params.q) {
      // nguồn xếp theo độ khớp tên nên phải tải hết rồi tự xếp, sau đó hiện dần
      const found = person
        ? await searchPerson(person, params, signal)
        : await searchAll(params, signal);
      const list = person ? found : sortPlayers(found, params.sort);
      total = person ? list.length : found.total;
      loaded = list.length;
      let at = 0;
      nextPage = async () => {
        const players = list.slice(at, at + SEARCH_PAGE);
        at += SEARCH_PAGE;
        return { players, done: at >= list.length };
      };
    } else {
      let page = 0;
      nextPage = async () => {
        const res = await api.search({ ...params, page: page + 1 }, signal);
        if (!res.players && page) throw new Error('Nguồn trả về rỗng');
        page += 1;
        const players = res.players ?? [];
        total = res.total ?? total;
        return { players, done: page >= (res.totalPages ?? 1) || !players.length };
      };
    }
    const shown = new Set();
    const take = (players) => players.filter((p) => !shown.has(p.id) && shown.add(p.id));
    const showCount = () => {
      if (!countEl) return;
      const n = total > shown.size ? `${shown.size} / ${total.toLocaleString('vi-VN')}` : String(shown.size);
      countEl.textContent = person ? `${n} mùa thẻ của ${person.label} (${posLbl})` : `${n} cầu thủ (${posLbl})`;
    };

    const first = await nextPage();
    // huỷ lúc đang đọc nội dung thì api trả về rỗng thay vì ném lỗi
    if (signal.aborted) return;
    const rows = take(first.players);
    showCount();
    box.replaceChildren(...(rows.length ? rows.map(candidateRow) : [emptyResult()]));

    // tên quá chung: nguồn còn nhiều hơn số đã tải, phải nói rõ
    const capNote = () => {
      if (loaded !== null && total > loaded) {
        box.append(h('p', { class: 'muted sm-empty' }, `Chỉ tải được ${loaded} kết quả đầu, gõ thêm tên hoặc thêm bộ lọc để thu hẹp.`));
      }
    };
    if (first.done) { capNote(); return; }
    const more = h('button', {
      type: 'button',
      class: 'btn-cut sm-more',
      onclick: async () => {
        more.disabled = true;
        more.textContent = 'Đang tải…';
        try {
          const next = await nextPage();
          if (signal.aborted) return;
          more.before(...take(next.players).map(candidateRow));
          showCount();
          if (next.done) { more.remove(); capNote(); return; }
          more.textContent = 'Xem thêm';
        } catch (err) {
          if (signal.aborted) return;
          more.textContent = 'Chưa tải được, bấm để thử lại';
        }
        more.disabled = false;
      },
    }, 'Xem thêm');
    box.append(more);
  } catch (err) {
    if (err.name !== 'AbortError') {
      box.replaceChildren(h('p', { class: 'muted' }, err.message), h('button', { onclick: runSearch }, 'Thử lại'));
    }
  }
}

function candidateRow(p) {
  const isCurrent = getSlot(selected)?.player?.id === p.id;
  const used = !isCurrent && allSquadSlots().some((s, i) => i !== selected && s.player && samePerson(s.player, p));
  const mPrice = p.vn_market?.price > 0 ? shortBp(p.vn_market.price) : '';
  const sc = seasons.get(p.class_id);
  const golds = (extractTraits(p.properties) ?? []).filter((t) => t.gold);
  return h('div', { class: `cand-card ${isCurrent ? 'current' : ''} ${used ? 'used' : ''}` },
    h('img', { class: 'cand-thumb', src: api.img(p.thumb), alt: '', loading: 'lazy' }),
    h('div', { class: 'cand-info' },
      h('div', { class: 'cand-name-row' },
        h('span', { class: 'cname' }, p.name_sort || p.name),
        ...golds.slice(0, 2).map((g) => h('span', { class: 'cand-gt', title: `Chỉ số ẩn vàng: ${g.name}` },
          g.icon ? h('img', { src: api.img(g.icon), alt: '' }) : '★'))),
      h('div', { class: 'cand-sub' },
        h('span', { class: 'cand-pay num', title: `Lương ${p.pay}` }, String(p.pay)),
        sc?.thumb && h('img', { class: 'mini', src: api.img(sc.thumb), alt: '' }),
        h('span', {}, `${sc?.name ?? ''} · ${Object.keys(p.position ?? {}).join('/').toUpperCase()}`))),
    h('div', { class: 'cand-metrics num' },
      h('span', { class: 'cand-ovr' }, String(p.ovr)),
      mPrice && h('span', { class: 'cand-price' }, mPrice)),
    h('button', {
      type: 'button',
      class: 'cand-pick',
      disabled: isCurrent || used,
      onclick: () => addPlayer(p, true),
    }, isCurrent ? 'Đang dùng' : used ? 'Trong đội' : '+ Chọn'));
}

/* ---------- tải chi tiết & thêm cầu thủ ---------- */
const detailInFlight = new Set();
// tra lại ô theo id đội mỗi lần: hoàn tác thay cả data nên tham chiếu giữ qua await sẽ cũ
function slotIn(squadId, i) {
  const sq = data.squads.find((s) => s.id === squadId);
  return i < BENCH_OFFSET ? sq?.slots[i] : sq?.bench?.[i - BENCH_OFFSET];
}

async function backfillSlotTraits(i, force = false) {
  const squadId = squad().id;
  const s = slotIn(squadId, i);
  if (!s?.player || (!force && s.traits != null && s.specs?.height)) return;
  const pid = s.player.id;
  const key = `${squadId}:${i}:${pid}`;
  if (detailInFlight.has(key)) return;
  detailInFlight.add(key);
  try {
    const d = await api.detail(pid);
    const cur = slotIn(squadId, i);
    if (cur?.player?.id !== pid) return;
    const tr = extractTraits(d.popup?.properties ?? d.player?.properties) ?? [];
    const sp = extractSpecs(d.popup, d.player) ?? {};
    Object.assign(cur, {
      traits: tr,
      specs: sp,
      posOvrs: cur.posOvrs ?? d.info?.pos ?? null,
      clubs: cur.clubs?.length ? cur.clubs : (d.info?.clubs ?? []),
      nation: cur.nation ?? d.info?.team ?? null,
    });
    store.save(data);
    render();
  } catch { /* bỏ qua */ } finally {
    detailInFlight.delete(key);
  }
}

async function addPlayer(p, fromModal = false) {
  const squadId = squad().id, i = selected;
  const prev = getSlot(i);
  const nextLv = fromModal ? 1 : (prev.lv || 1);
  const market = p.vn_market?.price > 0 && p.vn_market.grade === nextLv ? { grade: nextLv, value: p.vn_market.price } : null;
  const initTraits = extractTraits(p.properties);
  const initSpecs = extractSpecs(null, p);
  const slot = {
    ...store.emptySlot(),
    lv: nextLv,
    coach: prev.coach,
    extraGoldTrait: null,
    player: store.slimPlayer(p),
    price: market,
    traits: initTraits,
    specs: initSpecs,
  };
  change(() => setSlot(i, slot));
  if (fromModal && $('#scoutModal').open) $('#scoutModal').close();
  commit();
  renderPanel();
  try {
    const d = await api.detail(p.id);
    const cur = slotIn(squadId, i);
    if (cur?.player?.id !== p.id) return;
    const traits = extractTraits(d.popup?.properties ?? d.player?.properties) ?? initTraits ?? [];
    const specs = extractSpecs(d.popup, d.player) ?? initSpecs ?? {};
    Object.assign(cur, { posOvrs: d.info?.pos ?? null, clubs: d.info?.clubs ?? [], nation: d.info?.team ?? null, traits, specs });
    commit();
  } catch {
    toast('Thiếu chi tiết cầu thủ: team color và OVR vị trí có thể sai');
  }
}

/* ---------- giá đội hình ---------- */
let priceTimer;
function schedulePrices() {
  clearTimeout(priceTimer);
  priceTimer = setTimeout(fetchPrices, 500);
}
async function fetchPrices() {
  const need = allSquadSlots().map((s, i) => ({ s, i }))
    .filter(({ s }) => s.player && !priceOf(s))
    .map(({ s, i }) => ({ s, i, id: s.player.id, grade: s.lv, key: `${s.player.id}:${s.lv}` }))
    .filter((x) => !priceTried.has(x.key) || priceTried.get(x.key));
  const cached = need.filter((x) => priceTried.get(x.key));
  for (const x of cached) x.s.price = { grade: x.grade, value: priceTried.get(x.key) };
  const ask = need.filter((x) => !priceTried.has(x.key));
  if (!ask.length) { if (cached.length) { store.save(data); render(); } return; }
  ask.forEach((x) => priceTried.set(x.key, 0));
  let failed = false;
  for (let from = 0; from < ask.length; from += PRICE_BATCH) {
    const part = ask.slice(from, from + PRICE_BATCH);
    try {
      const { items = [] } = await api.prices(part.map((x) => {
        const p = x.s.player;
        return { slotKey: String(x.i), fo4sId: p.id < 999e6 ? p.id : null, spid: p.spid, name: p.short,
          classId: p.class_id, seasonName: seasons.get(p.class_id)?.name ?? null, grade: x.grade };
      }));
      for (const item of items) {
        const x = part.find((a) => String(a.i) === item.slotKey);
        if (x && item.price > 0) priceTried.set(x.key, item.price);
      }
    } catch {
      // chỉ lô lỗi được hỏi lại ở lần sau, giá các lô khác vẫn giữ
      part.forEach((x) => priceTried.delete(x.key));
      failed = true;
    }
  }
  for (const s of data.squads.flatMap((q) => [...q.slots, ...(q.bench ?? [])])) {
    if (!s.player || priceOf(s)) continue;
    const hit = priceTried.get(`${s.player.id}:${s.lv}`);
    if (hit > 0) s.price = { grade: s.lv, value: hit };
  }
  store.save(data);
  render();
  if (failed) toast('Không lấy được một phần giá, sẽ thử lại ở lần sửa sau');
}

/* ---------- tự động build ---------- */
/* ---------- chia ngân sách cho 3 tuyến: hai mốc kéo trên một thanh ---------- */
const ALLOC_MIN = 10; // nguồn yêu cầu mỗi tuyến tối thiểu 10%
const allocation = () => {
  const a = Number($('#cutA').value), b = Number($('#cutB').value);
  return { fw: a, mf: b - a, df: 100 - b };
};
function drawAllocation() {
  const share = allocation(), budget = Number($('#budget').value) || 0;
  const bar = $('#allocBar');
  bar.style.setProperty('--a', `${share.fw}%`);
  bar.style.setProperty('--b', `${share.fw + share.mf}%`);
  $('#allocOut').replaceChildren(...[['fw', 'Công'], ['mf', 'Giữa'], ['df', 'Thủ + TM']].map(([key, label]) => h('span', { class: key },
    h('small', {}, label),
    h('b', { class: 'num' }, `${share[key]}%`),
    h('small', { class: 'num' }, `${(budget * share[key] / 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}b`))));
}
function setupAllocation() {
  const a = $('#cutA'), b = $('#cutB');
  a.value = Math.round(boot.allocation.fw);
  b.value = Math.round(boot.allocation.fw + boot.allocation.mf);
  a.oninput = () => { a.value = Math.min(Math.max(Number(a.value), ALLOC_MIN), Number(b.value) - ALLOC_MIN); drawAllocation(); };
  b.oninput = () => { b.value = Math.max(Math.min(Number(b.value), 100 - ALLOC_MIN), Number(a.value) + ALLOC_MIN); drawAllocation(); };
  $('#budget').oninput = drawAllocation;
  drawAllocation();
}

async function runAuto() {
  const btn = $('#autoRun'), msg = $('#autoMsg'), prog = $('#autoProg');
  const squadId = squad().id, key = formation().key;
  const secondary = Number($('#color2').value);
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  prog.hidden = false;
  const t0 = Date.now();
  const tick = setInterval(() => { msg.textContent = `Đang tìm đội hình… ${Math.round((Date.now() - t0) / 1000)}s`; }, 500);
  try {
    const res = await api.autoBuild({ budget: Math.round(Number($('#budget').value) * 1e9), formation: key,
      teamColorId: Number($('#color1').value), secondaryTeamColorId: secondary || undefined,
      style: $('#style').value, lineAllocation: allocation() });
    const built = res.data?.slots;
    if (!built?.length) throw new Error('Không tìm được đội phù hợp, thử tăng ngân sách hoặc đổi team color.');
    const positions = (boot.formations.find((f) => f.key === key) ?? boot.formations[0]).positions;
    const free = positions.map((_, i) => i);
    const next = Array.from({ length: 11 }, store.emptySlot);
    for (const b of built) {
      const at = free.findIndex((i) => positions[i] === b.positionName);
      const i = free.splice(Math.max(0, at), 1)[0];
      if (i === undefined) break;
      const base = b.fo4sPlayer ?? { id: b.fo4sId ?? b.spid, name: b.name, class_id: b.fo4sClassId ?? 0, thumb: null,
        position: { [posKey(b.positionName)]: b.baseOvr }, ovr: b.baseOvr };
      next[i] = { ...store.emptySlot(), lv: b.grade, posOvrs: b.posOvrs ?? null, clubs: b.clubs ?? [], nation: b.nation ?? null,
        player: store.slimPlayer({ ...base, spid: b.spid, pay: b.wage }), price: b.price > 0 ? { grade: b.grade, value: b.price } : null };
    }
    const target = data.squads.find((s) => s.id === squadId);
    if (!target) throw new Error('Đội này không còn (đã xoá hoặc hoàn tác), kết quả build bị bỏ.');
    change(() => {
      target.slots = next;
      target.formation = key;
      data.current = target.id;
    });
    selected = null;
    closeSheet();
    commit();
    renderPanel();
    next.forEach((s, idx) => { if (s.player && (s.traits == null || s.specs == null)) backfillSlotTraits(idx); });
    msg.textContent = '';
    $('#autoDialog').close();
    const spent = next.reduce((a, s) => a + (s.price?.value ?? 0), 0);
    const budget = Number($('#budget').value) * 1e9;
    undoToast(spent > budget ? `Đã build, nhưng tổng giá ${formatBp(spent)} vượt ngân sách`
      : `Đã build xong trong ${Math.round((Date.now() - t0) / 1000)}s`);
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    clearInterval(tick);
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    prog.hidden = true;
  }
}

/* ---------- chia sẻ đội bằng mã / link ---------- */
const formationKeys = () => boot.formations.map((f) => f.key);
let shareSeq = 0; // bỏ kết quả của lần mở hộp thoại trước

function resetShareDialog(incoming) {
  shareSeq++;
  $('#shareDialog').classList.toggle('incoming', incoming);
  $('#shareTitle').textContent = incoming ? 'Nhập đội được chia sẻ' : 'Chia sẻ đội';
  for (const id of ['#shareCode', '#shareLink', '#shareIn']) $(id).value = '';
  $('#shareMsg').textContent = '';
  $('#shareImport').disabled = false;
  const dlg = $('#shareDialog');
  if (!dlg.open) dlg.showModal();
  return shareSeq;
}

async function openShare() {
  const seq = resetShareDialog(false);
  try {
    const code = await encodeSquad(squad());
    if (seq !== shareSeq) return;
    $('#shareCode').value = code;
    $('#shareLink').value = `${location.origin}${location.pathname}${SHARE_HASH}${code}`;
  } catch (err) {
    if (seq === shareSeq) $('#shareMsg').textContent = err.message;
  }
}

async function copyField(sel) {
  const field = $(sel);
  if (!field.value) return;
  try {
    await navigator.clipboard.writeText(field.value); // không có khi mở qua http bằng IP
    $('#shareMsg').textContent = 'Đã chép.';
  } catch {
    field.focus();
    field.select();
    $('#shareMsg').textContent = 'Không chép tự động được: đã bôi đen sẵn, hãy tự chép (⌘C / Ctrl+C).';
  }
}

async function importShared() {
  const seq = shareSeq;
  const btn = $('#shareImport');
  btn.disabled = true;
  try {
    const shared = await decodeSquad($('#shareIn').value, formationKeys());
    if (seq !== shareSeq || !$('#shareDialog').open) return;
    // luôn tạo đội mới, không ghi đè
    const next = { ...store.newSquad(data.squads.length + 1, shared.formation), ...shared };
    change(() => {
      data.squads.push(next);
      data.current = next.id;
    });
    selected = null;
    pinnedTcKey = null;
    closeSheet();
    $('#shareDialog').close();
    commit();
    renderPanel();
    backfillMissing();
    undoToast(`Đã nhập "${next.name}"`);
  } catch (err) {
    if (seq === shareSeq) $('#shareMsg').textContent = err.message;
  } finally {
    if (seq === shareSeq) btn.disabled = false;
  }
}

// mở link #doi=... : xem trước rồi hỏi, không tự nhập
async function openIncoming() {
  if (!location.hash.startsWith(SHARE_HASH)) return;
  const link = location.hash;
  const seq = resetShareDialog(true);
  $('#shareImport').disabled = true;
  try {
    const s = await decodeSquad(link, formationKeys());
    if (seq !== shareSeq) return;
    $('#shareIn').value = link.slice(SHARE_HASH.length);
    $('#shareMsg').textContent = `"${s.name}" · ${s.formation} · ${s.slots.filter((x) => x.player).length} đá chính, `
      + `${s.bench.filter((x) => x.player).length} dự bị. Bấm Nhập để thêm thành đội mới, đội hiện có giữ nguyên.`;
    $('#shareImport').disabled = false;
  } catch (err) {
    if (seq === shareSeq) $('#shareMsg').textContent = err.message;
  }
}

/* ---------- ảnh xuất ---------- */
// cùng dữ liệu với buildCardEl, đưa cho canvas vẽ
function exportCard(s, o, pos) {
  const p = s.player;
  if (!p) return null;
  const season = seasons.get(p.class_id);
  const price = priceOf(s) || cachedPrice(p.id, s.lv) || 0;
  return {
    name: p.short, thumb: p.thumb, ovr: o.total, natural: o.natural !== false, pos,
    lv: s.lv, lvClass: lvClass(s.lv), pay: p.pay, price: price > 0 ? shortBp(price) : '',
    frame: season?.bg ?? null, palette: seasonPalette(season?.name ?? ''), seasonIcon: season?.thumb ?? null,
    goldTraits: slotTraitsWithExtra(s).filter((t) => t.gold).slice(0, 2).map((t) => t.icon),
  };
}

let saveFile = null;

function openSave(file) {
  saveFile = file;
  const canShare = navigator.canShare?.({ files: [file] }) ?? false;
  const android = /android/i.test(navigator.userAgent);
  $('#saveImg').src = URL.createObjectURL(file);
  $('#saveShare').hidden = !canShare;
  $('#saveShare').textContent = android ? 'Chia sẻ ảnh' : 'Lưu vào Ảnh';
  $('#saveDownload').hidden = canShare && !android; // iPhone: nút tải chỉ đưa ảnh vào Tệp
  $('#saveDownload').className = android ? 'primary' : 'btn-cut';
  $('#saveShare').className = android ? 'btn-cut' : 'primary';
  $('#saveHint').textContent = android
    ? 'Bấm "Tải về máy": ảnh hiện trong Thư viện, album Download.'
    : canShare ? 'Bấm "Lưu vào Ảnh", rồi chọn "Lưu hình ảnh". Hoặc nhấn giữ vào ảnh.' : 'Nhấn giữ vào ảnh để lưu vào Ảnh.';
  $('#saveDialog').showModal();
}

function setupSaveDialog() {
  const dlg = $('#saveDialog');
  $('#saveClose').onclick = () => dlg.close();
  dlg.addEventListener('close', () => {
    URL.revokeObjectURL($('#saveImg').src);
    $('#saveImg').removeAttribute('src');
    saveFile = null;
  });
  // gọi share ngay trong cú bấm: iOS từ chối nếu phải chờ dựng ảnh trước
  $('#saveShare').onclick = () => navigator.share({ files: [saveFile] })
    .catch((err) => { if (err.name !== 'AbortError') toast('Không mở được bảng chia sẻ, hãy nhấn giữ vào ảnh'); });
  $('#saveDownload').onclick = () => downloadFile(saveFile);
}

function exportView() {
  const sum = summary(), pts = points();
  const bench = benchSlots();
  const benchBp = bench.reduce((a, s) => a + (s.player ? priceOf(s) || cachedPrice(s.player.id, s.lv) || 0 : 0), 0);
  return {
    name: squad().name, formation: formation().key,
    avg: sum.avg ? String(sum.avg) : '—', count: sum.count, fw: sum.fw || '—', mf: sum.mf || '—', df: sum.df || '—',
    salary: sum.salary, cap: boot.salaryCap, price: sum.price ? `${formatBp(sum.price)} BP` : '—', unpriced: sum.unpriced,
    benchPrice: benchBp ? `${formatBp(benchBp)} BP` : '',
    starters: slots().map((s, i) => ({ top: pts[i].top, left: pts[i].left, pos: s.pos, card: exportCard(s, sum.ovrs[i], s.pos) })),
    bench: bench.map((s, i) => exportCard(s, s.player && slotOvrAt(BENCH_OFFSET + i, sum), primaryPos(s.player))),
    colors: sum.active,
  };
}

/* ---------- khởi động ---------- */
function createNewSquad() {
  const s = store.newSquad(data.squads.length + 1, formation().key);
  change(() => {
    data.squads.push(s);
    data.current = s.id;
  });
  selected = null;
  pinnedTcKey = null;
  closeSheet();
  commit();
  renderPanel();
}

function deleteCurrentSquad() {
  const { name } = squad();
  if (!confirm(`Xoá "${name}"?`)) return;
  change(() => {
    data.squads = data.squads.filter((s) => s.id !== data.current);
    if (!data.squads.length) data.squads.push(store.newSquad());
    data.current = data.squads[0].id;
  });
  selected = null;
  pinnedTcKey = null;
  closeSheet();
  commit();
  renderPanel();
  undoToast(`Đã xoá "${name}"`);
}

async function start() {
  $('#panel').replaceChildren(h('div', { class: 'panel-empty' }, h('p', { class: 'muted' }, 'Đang tải dữ liệu nền (lần đầu mất vài giây)…')));
  try {
    boot = await api.bootstrap();
  } catch (err) {
    $('#panel').replaceChildren(h('div', { class: 'panel-empty' }, h('p', {}, err.message), h('button', { onclick: start }, 'Thử lại')));
    return;
  }
  seasons = new Map(boot.seasons.map((s) => [s.id, s]));
  traitMap = new Map((boot.traits ?? []).map((t) => [normTrait(t.name), t]));
  goldTraitList = (boot.traits ?? []).filter((t) => t.gold);
  data = store.load();

  $('#formation').replaceChildren(...boot.formations.map((f) => h('option', { value: f.key }, f.key)));
  const colors = () => boot.teamColors.map((c) => h('option', { value: c.id }, c.name));
  $('#color1').replaceChildren(...colors());
  $('#color2').replaceChildren(h('option', { value: 0 }, 'Không'), ...colors());

  $('#formation').onchange = (e) => { change(() => { squad().formation = e.target.value; }); commit(); renderPanel(); };
  $('#squads').onchange = (e) => {
    data.current = e.target.value; selected = null; pinnedTcKey = null; closeSheet(); commit(); renderPanel();
    backfillMissing();
  };
  const rename = (e) => { squad().name = e.target.value || 'Không tên'; store.save(data); render(); };
  $('#squadName').oninput = rename;
  $('#mobSquadName').oninput = rename;
  $('#newSquad').onclick = createNewSquad;
  $('#mobNewSquad').onclick = () => { $('#mobSquadMenu').hidden = true; createNewSquad(); };
  $('#delSquad').onclick = deleteCurrentSquad;
  $('#mobDelSquad').onclick = () => { $('#mobSquadMenu').hidden = true; deleteCurrentSquad(); };

  $('#mobMenuBtn').onclick = () => {
    const m = $('#mobSquadMenu');
    m.hidden = !m.hidden;
    $('#mobMenuBtn').setAttribute('aria-expanded', String(!m.hidden));
  };
  $('#sheetBackdrop').onclick = closeSheet;
  $('#undoBtn').onclick = undo;
  $('#shareBtn').onclick = openShare;
  $('#mobShare').onclick = () => { $('#mobSquadMenu').hidden = true; openShare(); };
  $('#shareClose').onclick = () => $('#shareDialog').close();
  // nhập xong hoặc từ chối (đóng hộp thoại) thì bỏ hash, tải lại trang không hỏi nữa
  $('#shareDialog').addEventListener('close', () => {
    if (location.hash.startsWith(SHARE_HASH)) history.replaceState(null, '', location.pathname + location.search);
  });
  $('#copyCode').onclick = () => copyField('#shareCode');
  $('#copyLink').onclick = () => copyField('#shareLink');
  $('#shareImport').onclick = importShared;
  $('#shareIn').oninput = () => { $('#shareImport').disabled = false; $('#shareMsg').textContent = ''; };
  addEventListener('hashchange', openIncoming);

  const scoutModal = $('#scoutModal');
  $('#smClose').onclick = () => scoutModal.close();
  scoutModal.addEventListener('click', (e) => { if (e.target === scoutModal) scoutModal.close(); });

  setupAllocation();
  $('#autoBtn').onclick = () => $('#autoDialog').showModal();
  $('#autoForm').onsubmit = (e) => {
    if (e.submitter?.value !== 'run') return;
    e.preventDefault();
    runAuto();
  };
  setupSaveDialog();
  $('#exportBtn').onclick = async () => {
    const btn = $('#exportBtn');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      const file = await exportPng(exportView());
      // điện thoại: tải thẳng thì iPhone cất vào Tệp, nên mở ảnh ra để lưu vào thư viện
      if (matchMedia('(pointer: coarse)').matches) openSave(file);
      else downloadFile(file);
    }
    catch { toast('Không xuất được ảnh'); }
    finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  };
  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
      // đang gõ chữ thì để trình duyệt hoàn tác chữ; đang mở hộp thoại thì không đụng đội phía sau
      if (e.target.closest?.('input, textarea, [contenteditable]') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      undo();
      return;
    }
    if (e.key === 'Escape' && !$('#autoDialog').open && !scoutModal.open && selected !== null) {
      closeSheet();
      selected = null;
      render();
      renderPanel();
    }
  });

  commit();
  renderPanel();
  backfillMissing();
  openIncoming();
}
start();
