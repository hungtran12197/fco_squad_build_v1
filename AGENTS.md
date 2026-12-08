# AGENTS.md — Luật làm việc trong repo này

Repo: **fco-squad-builder** — Cloudflare Worker phục vụ giao diện tĩnh + proxy API
+ proxy ảnh cho tool FC Online. Nguồn dữ liệu: `binhbecay.com`.

> Đọc hết file này trước khi sửa bất cứ dòng nào.
> File này áp dụng cho **mọi** agent/người: Claude Code, Codex, Cursor, Copilot,
> Gemini CLI, Windsurf, hay bất kỳ AI nào khác được thả vào repo.

---

## 1. Ba vùng file

### 🔴 LOCKED — không được sửa

Đổi một byte là `npm run build` fail và deploy bị chặn.

| File | Vì sao khoá |
|---|---|
| `wrangler.toml` | Tên worker, `main`, `[assets]`, `run_worker_first`, binding KV. Sai một dòng là `/api/*` rơi vào fallback `index.html` → cả app chết, hoặc deploy đè nhầm worker khác. |
| `src/worker.js` | Router 6 route, header giả lập Chrome, UA, `Referer/Origin`, cache key, TTL, `MAX_BODY`. Đây là phần "không bị nguồn phát hiện". |
| `src/merge.js` | Bản dịch cấu trúc `bootstrap` của nguồn. Nguồn đổi format thì mới được đụng — và phải test lại. |
| `public/js/api.js` | Hợp đồng API giữa UI và Worker (6 hàm export). Mọi module UI gọi qua đây. |
| `package.json` | Script build/deploy + dependency. Thêm dep lạ = build trên Cloudflare chết. |
| `scripts/guard.mjs` | Chính cái khoá này. Agent không được tự tháo khoá. |
| `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/protected-files.mdc`, `.github/CODEOWNERS` | Luật. Agent không được tự sửa luật của mình. |

`protected-files.json` giữ hash của các file trên — cũng không được sửa tay.

### 🟡 WATCH — được sửa, nhưng phải giữ đúng luật

| File | Luật khi sửa |
|---|---|
| `public/index.html` | Giữ `<script type="module" src="js/app.js?v=N">` và **tăng N** mỗi lần sửa (chống cache trình duyệt). |
| `public/js/*.js` (trừ `api.js`), `public/styles.css` | Sửa UI/logic thoải mái. Không được đổi tên hàm export mà module khác đang import. |
| `tests/*` | Được thêm test. **Không được sửa test để nó pass** — sai thì sửa code. |

### 🟢 FREE — thoải mái

`*.md` (trừ `AGENTS.md`/`CLAUDE.md`), `.gitignore`, `.github/workflows/*`,
file mới trong `docs/`.

---

## 2. Việc bị cấm, không cần hỏi lại

- ❌ **Không** chạy `node scripts/guard.mjs --update` để "cho qua". Đó là tự mở khoá.
- ❌ **Không** thêm dependency mới khi chưa được người chủ repo đồng ý. Worker Free
  plan giới hạn 10 ms CPU — thêm lib nặng là ăn Error 1102.
- ❌ **Không** đổi `UPSTREAM`, `UA`, block `BASE_HEADERS`, `Referer/Origin`.
  Đó là toàn bộ lý do tool không bị nguồn chặn.
- ❌ **Không** đổi `[assets] run_worker_first` — mất `/api/*` là app trắng trang.
- ❌ **Không** đổi 6 route: `/api/bootstrap`, `/api/fco/players`,
  `/api/fco/players/:id`, `/api/fco/dc/squad-builder`, `/api/fco/vn-prices`, `/img`.
  UI và worker phải khớp nhau.
- ❌ **Không** hardcode mùa giải / formation / màu áo / CLB. Tất cả lấy động từ
  `/api/bootstrap`. Hardcode = mùa mới ra là tool sai.
- ❌ **Không** commit `node_modules/`, `.wrangler/`, `bootstrap.json`, `.dev.vars`,
  hay bất kỳ token/API key nào.
- ❌ **Không** format lại toàn bộ file (prettier/rewrite) — làm diff rác và che
  mất thay đổi thật.

---

## 3. Nếu bắt buộc phải sửa file LOCKED

Dừng lại, làm đúng 4 bước:

1. Nói rõ với người chủ: file nào, đổi gì, vì sao không thể tránh.
2. Sửa **đúng một chỗ**, không kèm refactor.
3. Chạy `npm run verify` — phải xanh (test + hash khớp sau khi chốt lại).
4. Chốt hash trong **một commit riêng**:

```bash
node scripts/guard.mjs --update
git add protected-files.json
git commit -m "chore(guard): re-seal <file> — <lý do>"
```

Không gộp commit "chốt hash" vào commit tính năng. Người review phải nhìn thấy
đúng file lõi nào vừa bị đổi.

Muốn xem nhanh file nào đang bị lệch:

```bash
node scripts/guard.mjs --list
```

---

## 4. Kiểm tra trước khi báo "xong"

```bash
npm ci          # hoặc npm install
npm run verify  # guard + toàn bộ test, không gọi mạng
npm run dev     # chạy local ở http://localhost:8787
```

Local chạy được thì mở thử:

- `http://localhost:8787/` → giao diện hiện
- `http://localhost:8787/api/health` → `{"worker":"ok","upstream":200,...}`

`upstream: 403` / `429` = nguồn chặn dải IP Cloudflare, **không phải** lỗi code
vừa sửa. Đừng đi sửa `worker.js` vì cái này.

Xong việc thì nói rõ: đã đổi file nào, đã chạy lệnh gì, kết quả ra sao. Không
được nói "đã test" nếu chưa chạy lệnh nào.

---

## 5. Deploy

Repo nối Git với Cloudflare Workers Builds: **push lên `main` là tự build + deploy**.

- Build command: `npm ci && npm run build`
- Deploy command: `npx wrangler deploy`

Vì `build` có chạy `guard`, sửa lậu file LOCKED là build đỏ, **không lên production**.
Chi tiết: `HUONG-DAN-GIT-CLOUDFLARE.md`.
