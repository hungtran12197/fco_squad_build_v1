// Gộp /api/fco/metadata + /api/fco/dc/meta thành payload gọn cho giao diện.
// Bản dịch 1:1 từ bootstrap() trong server.py.

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function mergeBootstrap(md, meta) {
  const options = meta?.squadBuilderOptions?.data ?? {};

  const names = new Map((meta?.dims?.positions ?? []).map((p) => [String(p.positionId), p.name]));
  const colors = new Map((meta?.dims?.teamcolors ?? []).map((c) => [c.teamColorId, c]));

  // màu áo: ưu tiên danh sách phổ biến, phần còn lại nối sau
  const popular = meta?.teamcolors?.teamcolors?.items ?? [];
  const merged = new Map(popular.map((c) => [c.teamColorId, c]));
  const order = [];
  const seen = new Set();
  for (const c of popular) {
    if (c && c.teamColorId != null && !seen.has(c.teamColorId)) {
      seen.add(c.teamColorId);
      order.push(c.teamColorId);
    }
  }
  for (const id of colors.keys()) {
    if (!seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }

  // quốc gia: sắp xếp giảm dần theo order
  const nations = [];
  for (const g of md?.fo4s?.nations ?? []) {
    for (const c of g?.childs ?? []) {
      if (!c?.name) continue;
      nations.push({ id: c.id, name: c.name, _o: num(c.order) });
    }
  }
  nations.sort((a, b) => b._o - a._o);
  for (const n of nations) delete n._o;

  const leagues = (md?.fo4s?.leagues ?? [])
    .filter((g) => g?.name)
    .map((g) => ({ id: g.id, name: g.name }));

  const clubs = [];
  for (const g of md?.fo4s?.leagues ?? []) {
    for (const c of g?.childs ?? []) {
      if (!c?.name) continue;
      clubs.push({ id: c.id, name: c.name, leagueId: g.id, _o: num(c.order) });
    }
  }
  clubs.sort((a, b) => b._o - a._o);
  for (const c of clubs) delete c._o;

  const seasons = (md?.fo4s?.classes ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    thumb: c.thumb ?? null,
    bg: c.dcSeasonId
      ? `https://fifaaddict.com/fo4squad/assets/img/fo4cards/c${c.dcSeasonId}.png`
      : null,
  }));

  const traits = (meta?.dims?.traits ?? [])
    .filter((t) => t?.type === "chisoan" || t?.type === "chisoanvang")
    .map((t) => ({ name: t.name, gold: t.type === "chisoanvang", icon: t.iconLink ?? null }));

  const builds = { 1435: "Nhỏ", 1436: "TB", 1437: "To" };
  for (const b of md?.fo4s?.builds ?? []) {
    if (b?.name) builds[String(b.id)] = b.name;
  }

  const formations = (options?.formations ?? []).map((f) => ({
    key: f.formation,
    positions: (f.positions ?? []).map((i) => names.get(String(i)) ?? null),
  }));

  return {
    formations,
    teamColors: order.map((id) => ({
      id,
      name: (merged.get(id) ?? colors.get(id))?.name ?? String(id),
    })),
    seasons,
    nations,
    leagues,
    clubs,
    traits,
    builds,
    salaryCap: num(md?.fo4s?.formationPayLimit, 310) || 310,
    allocation: options?.lineAllocation?.defaults ?? null,
  };
}
