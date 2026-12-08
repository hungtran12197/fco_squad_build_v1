// Cloudflare Worker: phục vụ giao diện tĩnh + proxy API + proxy ảnh.
// Request ra ngoài đi bằng IP của Cloudflare, không lộ IP máy bạn.

import { mergeBootstrap } from "./merge.js";

const UPSTREAM = "https://binhbecay.com";

const IMG_HOSTS = new Set([
  "fo4s.net",
  "cdn.vn.garenanow.com",
  "cdn-fco.garenanow.com",
  "s1.fifaaddict.com",
  "fifaaddict.com",
]);

// Giả lập header của Chrome để nguồn không thấy dấu hiệu tool.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BASE_HEADERS = {
  "user-agent": UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
  "accept-encoding": "gzip, deflate, br",
  referer: "https://binhbecay.com/",
  origin: "https://binhbecay.com",
  "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-origin",
  priority: "u=1, i",
};

const PLAYERS_RE = /^\/api\/fco\/players(?:\/\d+)?$/;
const POST_ROUTES = {
  "/api/fco/dc/squad-builder": 0, // không cache
  "/api/fco/vn-prices": 600,
};
const MAX_BODY = 65536;

// ---------- tiện ích ----------

function json(status, data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

function fail(err) {
  const msg = String(err?.message ?? err ?? "unknown").slice(0, 200);
  return json(502, { error: "Không lấy được dữ liệu từ nguồn", detail: msg });
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function upFetch(url, { method = "GET", body = null, timeout = 90000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const headers = { ...BASE_HEADERS };
  if (body != null) headers["content-type"] = "application/json";
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body ?? undefined,
      signal: controller.signal,
      redirect: "follow",
    });
    const buf = await res.arrayBuffer();
    return {
      status: res.status,
      ctype: res.headers.get("content-type") || "",
      body: buf,
      finalUrl: res.url || url,
    };
  } catch (err) {
    return { status: 0, ctype: "", body: new ArrayBuffer(0), finalUrl: url, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

// Cache API: mỗi colo giữ riêng, đủ nhanh cho tool cá nhân.
const CACHE = caches.default;
const CACHE_ORIGIN = "https://cache.invalid/";

async function cacheRead(key) {
  const hit = await CACHE.match(new Request(CACHE_ORIGIN + key));
  if (!hit) return null;
  return {
    status: hit.status,
    ctype: hit.headers.get("content-type") || "application/json; charset=utf-8",
    body: await hit.arrayBuffer(),
  };
}

async function cacheWrite(key, { status, ctype, body }, ttl) {
  if (!ttl || status !== 200) return;
  await CACHE.put(
    new Request(CACHE_ORIGIN + key),
    new Response(body, {
      status,
      headers: {
        "content-type": ctype || "application/json; charset=utf-8",
        "cache-control": `public, max-age=${ttl}`,
      },
    }),
  );
}

function jsonResponse({ status, ctype, body }, maxAge = 0, source = "") {
  const headers = {
    "content-type": ctype || "application/json; charset=utf-8",
    "cache-control": maxAge ? `public, max-age=${maxAge}` : "no-store",
    "x-content-type-options": "nosniff",
  };
  if (source) headers["x-cache-source"] = source;
  return new Response(body, { status, headers });
}

// ---------- các route ----------

async function serveBootstrap(env, ctx) {
  // Nếu gắn KV (xem wrangler.toml) thì đọc bản dựng sẵn, khỏi tốn CPU.
  if (env.BOOT) {
    try {
      const hit = await env.BOOT.get("bootstrap:v1");
      if (hit) return jsonResponse({ status: 200, ctype: "application/json; charset=utf-8", body: hit }, 300, "kv");
    } catch {
      /* KV lỗi thì bỏ qua, dựng trực tiếp */
    }
  }

  const key = await sha256Hex("bootstrap:v1");
  const cached = await cacheRead(key);
  if (cached) return jsonResponse(cached, 3600, "edge");

  const [a, b] = await Promise.all([
    upFetch(UPSTREAM + "/api/fco/metadata"),
    upFetch(UPSTREAM + "/api/fco/dc/meta"),
  ]);
  if (a.status !== 200 || b.status !== 200) {
    return json(502, {
      error: `Không tải được dữ liệu nền (${a.status}/${b.status})`,
      hint: a.status === 403 || a.status === 429
        ? "Nguồn đang chặn IP datacenter. Xem mục «Nếu bị chặn» trong HUONG-DAN-CLOUDFLARE.md"
        : undefined,
    });
  }

  let merged;
  try {
    const decoder = new TextDecoder("utf-8");
    merged = mergeBootstrap(JSON.parse(decoder.decode(a.body)), JSON.parse(decoder.decode(b.body)));
  } catch (err) {
    return json(502, { error: "Dữ liệu nguồn đổi cấu trúc", detail: String(err).slice(0, 200) });
  }

  const body = JSON.stringify(merged);
  const value = { status: 200, ctype: "application/json; charset=utf-8", body };
  ctx.waitUntil(cacheWrite(key, value, 21600));
  return jsonResponse(value, 3600, "origin");
}

async function proxyJson(target, { method = "GET", body = null, ttl = 0 } = {}, ctx) {
  const key = await sha256Hex(`${method} ${target} ${body ? await sha256Hex(body) : ""}`);
  const cached = await cacheRead(key);
  if (cached) return jsonResponse(cached, ttl, "edge");

  const res = await upFetch(target, { method, body, timeout: method === "POST" ? 120000 : 90000 });
  if (res.status === 0) {
    return json(502, { error: "Không lấy được dữ liệu từ nguồn", detail: res.error?.slice(0, 160) });
  }
  const value = { status: res.status, ctype: res.ctype || "application/json; charset=utf-8", body: res.body };
  if (ttl) ctx.waitUntil(cacheWrite(key, value, ttl));
  return jsonResponse(value, ttl);
}

function imageAllowed(src) {
  try {
    const u = new URL(src);
    return (u.protocol === "http:" || u.protocol === "https:") && IMG_HOSTS.has(u.hostname) && !u.port;
  } catch {
    return false;
  }
}

async function serveImage(src, ctx) {
  if (!imageAllowed(src)) return json(400, { error: "ảnh không hợp lệ" });

  const key = await sha256Hex("img " + src);
  const cached = await cacheRead(key);
  if (cached) return jsonResponse(cached, 86400, "edge");

  const res = await upFetch(src, { timeout: 20000 });
  const ctype = res.ctype.toLowerCase();
  if (res.status !== 200 || !imageAllowed(res.finalUrl) || !ctype.startsWith("image/") || ctype.includes("svg")) {
    return new Response(null, { status: 404, headers: { "cache-control": "public, max-age=300" } });
  }
  const value = { status: 200, ctype: res.ctype, body: res.body };
  ctx.waitUntil(cacheWrite(key, value, 86400));
  return jsonResponse(value, 86400);
}

function sameOrigin(request, url) {
  const origin = request.headers.get("origin");
  if (!origin) return true; // curl / cùng origin
  try {
    return new URL(origin).host === url.host;
  } catch {
    return false;
  }
}

async function health(env) {
  const started = Date.now();
  const res = await upFetch(UPSTREAM + "/api/fco/metadata", { timeout: 15000 });
  return json(200, {
    worker: "ok",
    upstream: res.status === 0 ? "unreachable" : res.status,
    ms: Date.now() - started,
    kv: Boolean(env.BOOT),
    blockedHint:
      res.status === 403 || res.status === 429
        ? "Nguồn chặn IP Cloudflare — dùng cách 2 (cloudflared) trong hướng dẫn"
        : undefined,
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/api/health") return await health(env);

      if (path === "/api/bootstrap") {
        if (request.method !== "GET") return json(405, { error: "method not allowed" });
        return await serveBootstrap(env, ctx);
      }

      if (PLAYERS_RE.test(path)) {
        if (request.method !== "GET") return json(405, { error: "method not allowed" });
        const target = UPSTREAM + path + (url.search || "");
        return await proxyJson(target, { ttl: 600 }, ctx);
      }

      if (Object.prototype.hasOwnProperty.call(POST_ROUTES, path)) {
        if (request.method !== "POST") return json(405, { error: "method not allowed" });
        if (!sameOrigin(request, url)) return json(403, { error: "forbidden" });
        if ((request.headers.get("content-type") || "").split(";")[0].trim() !== "application/json") {
          return json(403, { error: "forbidden" });
        }
        const len = Number(request.headers.get("content-length") || 0);
        const text = await request.text();
        if (!(text.length > 0 && (len === 0 || len <= MAX_BODY) && text.length <= MAX_BODY)) {
          return json(413, { error: "yêu cầu quá lớn" });
        }
        return await proxyJson(UPSTREAM + path, { method: "POST", body: text, ttl: POST_ROUTES[path] }, ctx);
      }

      if (path === "/img") {
        if (request.method !== "GET") return json(405, { error: "method not allowed" });
        return await serveImage(url.searchParams.get("u") || "", ctx);
      }

      // còn lại: file tĩnh trong ./public
      if (path.startsWith("/api/")) return json(404, { error: "not found" });
      return await env.ASSETS.fetch(request);
    } catch (err) {
      return fail(err);
    }
  },
};
