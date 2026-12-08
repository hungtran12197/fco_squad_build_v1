# Nối Git với Cloudflare (Cách B) + khoá file cho agent khác

Mục tiêu: **push code lên GitHub là Cloudflare tự build + deploy**, không cần
`wrangler deploy` bằng tay, không cần token trong repo. Kèm theo: bộ khoá để
agent/AI khác không tự ý sửa file lõi.

---

## Phần 1 — Đưa code lên GitHub

Repo này chưa có git. Chạy trong thư mục `fco-worker`:

```bash
cd fco-worker
git init -b main
git add .
git commit -m "feat: worker + guard file lõi"
```

`.gitignore` đã chặn sẵn `node_modules/`, `.wrangler/`, `bootstrap.json`,
`.dev.vars`, `.env` — yên tâm `git add .` không nuốt rác.

Tạo repo trống trên GitHub (đừng tick "Add README"), rồi:

```bash
git remote add origin https://github.com/hungtran12197/fco-squad-builder.git
git push -u origin main
```

Kiểm tra `package-lock.json` **có** trong repo. Cloudflare build bằng `npm ci`,
thiếu lockfile là build đỏ ngay bước đầu.

---

## Phần 2 — Nối Git trong Cloudflare Dashboard (Cách B)

> Đây là thao tác trong tài khoản Cloudflare của bạn, mình không đăng nhập hộ được.
> Nhưng repo đã được chuẩn bị sẵn đúng mọi thứ Cloudflare cần — bạn chỉ bấm theo
> danh sách dưới, khoảng 2 phút.

### Bước 1 — Mở đúng worker

1. Vào https://dash.cloudflare.com
2. Menu trái → **Workers & Pages**
3. Bấm vào worker **`fco-squad-builder`** (đúng cái đang chạy, đừng tạo cái mới)

### Bước 2 — Vào mục Build

**Settings** → tab **Build**.

Nếu chưa nối git, ô *Git repository* đang trống và có nút **Connect** (hoặc
**Connect Git repository**). Bấm vào.

> Vài tài khoản hiển thị nút này ở trang **Overview** của worker thay vì trong
> Settings → Build. Chỗ nào có chữ **Connect Git** thì bấm chỗ đó, kết quả như nhau.

### Bước 3 — Cấp quyền GitHub

- Chọn **GitHub**
- Bấm **Install & Authorize** → Cloudflare mở trang GitHub
- Chọn **Only select repositories** → tick `fco-squad-builder` (đừng cho All
  repositories nếu không cần)
- **Install & Authorize**

### Bước 4 — Chọn repo + branch

| Ô | Điền |
|---|---|
| Repository | `hungtran12197/fco-squad-builder` |
| Branch (production) | `main` |
| Root directory | để trống (repo là gốc project) |

### Bước 5 — Build command & Deploy command

Đây là phần quan trọng nhất, điền **đúng như bảng**:

| Ô | Giá trị | Vì sao |
|---|---|---|
| **Build command** | `npm ci && npm run build` | `npm run build` chạy **guard** (khoá file lõi) + **test**. Sai là dừng, không lên production. |
| **Deploy command** | `npx wrangler deploy` | Đọc `wrangler.toml` có sẵn: `main = src/worker.js`, `[assets] directory = ./public`. |
| **Non-production branch deploys** | để mặc định (Disable) | Muốn có link preview cho PR thì bật, không thì thôi. |

Không điền gì vào *Environment variables* — worker này không cần secret nào.
(KV nếu sau này bật thì khai trong `wrangler.toml`, không phải ở đây.)

Bấm **Save and Deploy** (hoặc **Connect**).

### Bước 6 — Xem lần build đầu

Tab **Deployments** (hoặc **Builds**) → bấm vào lần build vừa chạy để xem log.

Log đúng trông như này:

```
Cloning repository...
Installing dependencies... npm ci
> node scripts/guard.mjs
✓ 14 file lõi nguyên vẹn.
> node --test tests/*.test.js tests/*.test.mjs
# pass 5 / # fail 0
npx wrangler deploy
Uploaded fco-squad-builder
Deployed https://fco-squad-builder.<tên-bạn>.workers.dev
```

Thấy `✓ file lõi nguyên vẹn` + `# fail 0` + `Deployed` là xong.

### Bước 7 — Kiểm tra thật

```bash
curl -s https://fco-squad-builder.<tên-bạn>.workers.dev/api/health
```

```json
{"worker":"ok","upstream":200,"ms":420,"kv":false}
```

`upstream: 200` = worker gọi được nguồn. Mở trang trên điện thoại, Ctrl+F5 một
lần cho sạch cache, thử: tìm cầu thủ → chi tiết → Auto build → giá.

### Từ giờ

```bash
git push          # ~30–60 giây sau tự lên production
```

Không cần `npx wrangler deploy` nữa. Vẫn dùng được lệnh đó khi cần deploy gấp
từ máy, không ảnh hưởng gì.

---

## Phần 3 — File nào agent khác KHÔNG được sửa

Có 5 lớp chặn, lớp nào cũng độc lập:

| Lớp | File | Chặn ai |
|---|---|---|
| 1. Luật chung | `AGENTS.md` | Mọi AI agent (Codex, Gemini CLI, Windsurf, Copilot...) tự đọc |
| 2. Claude Code | `CLAUDE.md` | Claude Code tự đọc |
| 3. Cursor | `.cursor/rules/protected-files.mdc` | Cursor tự đọc (`alwaysApply: true`) |
| 4. GitHub | `.github/CODEOWNERS` | Chặn merge PR vào file lõi khi bật branch protection |
| 5. Build | `scripts/guard.mjs` + `protected-files.json` | **Chặn cứng**: sửa lậu là build đỏ, không deploy |

5 lớp đầu là "nhắc", lớp 5 là "chặn thật". Agent có thể lờ file luật, nhưng
không lờ được build đỏ.

### 🔴 Tuyệt đối không sửa (LOCKED)

| File | Nếu bị sửa thì hỏng cái gì |
|---|---|
| `wrangler.toml` | Mất `run_worker_first` → `/api/*` rơi vào `index.html` → app trắng trang. Đổi `name` → deploy đè worker khác. |
| `src/worker.js` | Đổi `UPSTREAM`/`UA`/`BASE_HEADERS` → nguồn phát hiện, 403. Đổi route → UI gọi 404. |
| `src/merge.js` | Lệch cấu trúc dữ liệu nguồn → bảng cầu thủ sai/trống. |
| `public/js/api.js` | 6 hàm export là hợp đồng với Worker; đổi tên là mọi module UI gãy. |
| `package.json` | Thêm dependency nặng → vượt 10 ms CPU Free plan → Error 1102. |
| `scripts/guard.mjs` | Chính cái khoá. Sửa là hết bảo vệ. |
| `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*`, `.github/CODEOWNERS` | Luật. Agent không được tự sửa luật. |
| `protected-files.json` | Danh sách hash. Sửa tay = vô hiệu hoá guard. |

### 🟡 Được sửa, nhưng có điều kiện

| File | Điều kiện |
|---|---|
| `public/index.html` | Phải tăng `?v=N` trong `<script type="module" src="js/app.js?v=N">` |
| `public/js/*.js` (trừ `api.js`), `public/styles.css` | Không đổi tên hàm export đang được import |
| `tests/*` | Chỉ **thêm** test. Không sửa test để nó pass |

### 🟢 Thoải mái

`*.md` (trừ 2 file luật), `.github/workflows/*`, `docs/*`, file mới.

---

## Phần 4 — Cách dùng bộ khoá

```bash
npm run verify        # guard + test — chạy trước mỗi lần commit
npm run guard:list    # xem file nào lệch
```

Kiểm tra tay, ví dụ sửa thử `wrangler.toml`:

```bash
echo "# test" >> wrangler.toml
npm run verify
# ✗ [LOCKED] wrangler.toml
# Deploy đã bị chặn.
git checkout -- wrangler.toml   # khôi phục
```

### Khi bạn CỐ Ý sửa file lõi

Ví dụ đổi TTL cache trong `src/worker.js`:

```bash
# 1. sửa code
# 2. chốt hash lại — chỉ sau khi đã test xong
node scripts/guard.mjs --update
# 3. commit riêng, ghi rõ lý do
git add protected-files.json src/worker.js
git commit -m "chore(guard): re-seal src/worker.js — giảm TTL players xuống 5 phút"
git push
```

**Đừng bao giờ** để agent tự chạy `--update` rồi commit chung với commit tính năng.
Làm vậy là mất tác dụng của cả bộ khoá — người review không còn thấy file lõi nào
vừa bị đổi.

---

## Phần 5 — Bật branch protection (tuỳ chọn, nên làm nếu có người khác/agent push)

Trên GitHub repo → **Settings** → **Branches** → **Add branch protection rule**:

- Branch name pattern: `main`
- ✅ Require a pull request before merging
- ✅ Require review from Code Owners  ← đây là chỗ `CODEOWNERS` có tác dụng
- ✅ Do not allow bypassing the above settings

Trước khi bật, nhớ thay `<chu-repo>` trong `.github/CODEOWNERS` bằng username
GitHub thật của bạn (`hungtran12197`), nếu không GitHub không nhận file này.

Từ đó: agent muốn sửa `wrangler.toml` phải mở PR, PR đó bị đánh dấu "review
required" và không merge được nếu bạn không bấm Approve.

---

## Phần 6 — Lỗi hay gặp

| Log báo | Nguyên nhân | Xử |
|---|---|---|
| `npm ci can only install with an existing package-lock.json` | Lockfile không có trong repo | `git add package-lock.json` rồi push |
| `✗ [LOCKED] ...` + `Deploy đã bị chặn` | Có file lõi bị sửa | Nếu là sửa nhầm: `git checkout -- <file>`. Nếu cố ý: `npm run guard:update` + commit riêng |
| `Could not find wrangler.toml` | Root directory trong Cloudflare bị set sai | Để trống, hoặc trỏ đúng thư mục chứa `wrangler.toml` |
| `Authentication error` / `not authorized` | Repo private mà Cloudflare GitHub App chưa được cấp quyền | Vào GitHub → Settings → Applications → Cloudflare Workers & Pages → thêm repo |
| Build xanh nhưng web vẫn là bản cũ | Cache trình duyệt + edge | Ctrl+F5; edge tự hết trong ~1 giờ |
| `Error 1102` (exceeded CPU) | Bootstrap parse 6 MB JSON trên Free plan | Bật KV theo `HUONG-DAN-CLOUDFLARE.md` mục KV |
| Build chạy 2 lần mỗi lần push | Có cả GitHub Actions deploy lẫn Workers Builds | Repo này chỉ có `verify.yml` (test, không deploy) — không trùng |

---

## Kiểm tra nhanh mọi thứ đã sẵn sàng chưa

```bash
cd fco-worker
ls      # phải thấy: AGENTS.md CLAUDE.md wrangler.toml package.json
        #            package-lock.json protected-files.json
        #            src/ public/ scripts/ tests/ .github/ .cursor/
npm run verify   # phải xanh hết
git status       # phải sạch trước khi push
```
