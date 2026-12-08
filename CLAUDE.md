# CLAUDE.md

Repo này dùng **`AGENTS.md`** làm nguồn luật duy nhất. Đọc file đó trước khi sửa code.

Tóm tắt cực ngắn (chi tiết vẫn ở `AGENTS.md`):

- 🔴 **KHÔNG sửa**: `wrangler.toml`, `src/worker.js`, `src/merge.js`,
  `public/js/api.js`, `package.json`, `scripts/guard.mjs`, `AGENTS.md`.
  Đổi là `npm run build` fail → không deploy được.
- 🟡 Sửa UI/logic trong `public/` thì được, nhưng phải tăng `?v=N` ở
  `<script type="module" src="js/app.js?v=N">` trong `public/index.html`.
- ❌ Không chạy `node scripts/guard.mjs --update` để tự mở khoá.
- ✅ Trước khi báo xong: `npm ci && npm run verify`.
