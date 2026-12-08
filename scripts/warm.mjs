#!/usr/bin/env node
// Dựng sẵn payload bootstrap rồi lưu vào KV — Worker chỉ việc đọc ra trả về.
// Chạy trên máy bạn: node scripts/warm.mjs
import { writeFileSync } from "node:fs";
import { mergeBootstrap } from "../src/merge.js";

const UP = "https://binhbecay.com";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const headers = {
  "user-agent": UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
  referer: "https://binhbecay.com/",
};

async function get(path) {
  const res = await fetch(UP + path, { headers });
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
}

const [md, meta] = await Promise.all([get("/api/fco/metadata"), get("/api/fco/dc/meta")]);
const merged = mergeBootstrap(md, meta);
writeFileSync("bootstrap.json", JSON.stringify(merged));
console.log(
  `bootstrap.json xong: ${merged.formations.length} sơ đồ, ${merged.teamColors.length} màu áo, ` +
    `${merged.clubs.length} CLB, ${merged.nations.length} quốc gia`,
);
