// node --test tests/  (chỉ test hàm gộp dữ liệu, không gọi mạng)
import test from "node:test";
import assert from "node:assert/strict";
import { mergeBootstrap } from "../src/merge.js";

const md = {
  fo4s: {
    nations: [
      {
        childs: [
          { id: 2, name: "Nhật", order: "9" },
          { id: 1, name: "Việt Nam", order: "5" },
          { id: 3, name: "", order: "1" },
        ],
      },
    ],
    leagues: [
      {
        id: 10,
        name: "V-League",
        childs: [
          { id: 100, name: "CLB A", order: "3" },
          { id: 101, name: "", order: "8" },
          { id: 102, name: "CLB B", order: "7" },
        ],
      },
    ],
    classes: [{ id: 7, name: "Mùa 1", thumb: "t.png", dcSeasonId: 99 }],
    builds: [{ id: 1, name: "Cân bằng" }],
    formationPayLimit: "310",
  },
};

const meta = {
  squadBuilderOptions: {
    data: {
      formations: [{ formation: "4-3-3", positions: [1, 2, 3] }],
      lineAllocation: { defaults: { fw: 3, mf: 2, df: 4 } },
    },
  },
  dims: {
    positions: [
      { positionId: 1, name: "GK" },
      { positionId: 2, name: "CB" },
    ],
    teamcolors: [{ teamColorId: 5, name: "Đỏ" }],
    traits: [
      { name: "A", type: "chisoan", iconLink: "a.png" },
      { name: "B", type: "chisoanvang" },
      { name: "C", type: "khac" },
    ],
  },
  teamcolors: { teamcolors: { items: [{ teamColorId: 5, name: "Đỏ" }, { teamColorId: 6, name: "Xanh" }] } },
};

test("gộp đúng hình dạng payload", () => {
  const out = mergeBootstrap(md, meta);
  assert.equal(out.formations[0].key, "4-3-3");
  assert.deepEqual(out.formations[0].positions, ["GK", "CB", null]);
  assert.deepEqual(out.teamColors, [
    { id: 5, name: "Đỏ" },
    { id: 6, name: "Xanh" },
  ]);
  assert.deepEqual(out.nations.map((n) => n.name), ["Nhật", "Việt Nam"]);
  assert.deepEqual(out.clubs.map((c) => c.name), ["CLB B", "CLB A"]);
  assert.equal(out.clubs[0].leagueId, 10);
  assert.equal(out.nations[0]._o, undefined);
  assert.equal(out.clubs[0]._o, undefined);
  assert.equal(out.seasons[0].bg, "https://fifaaddict.com/fo4squad/assets/img/fo4cards/c99.png");
  assert.deepEqual(out.traits, [
    { name: "A", gold: false, icon: "a.png" },
    { name: "B", gold: true, icon: null },
  ]);
  assert.equal(out.builds["1435"], "Nhỏ");
  assert.equal(out.builds["1"], "Cân bằng");
  assert.equal(out.salaryCap, 310);
  assert.deepEqual(out.allocation, { fw: 3, mf: 2, df: 4 });
});

test("chịu được dữ liệu thiếu, không ném lỗi", () => {
  const out = mergeBootstrap({}, {});
  assert.deepEqual(out.formations, []);
  assert.deepEqual(out.teamColors, []);
  assert.equal(out.salaryCap, 310);
  assert.equal(out.allocation, null);
});
