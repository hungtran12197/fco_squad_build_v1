# Đưa tool lên Cloudflare Worker

Bản này bọc lại toàn bộ `server.py` sang JavaScript chạy trên Cloudflare:
6 route (`/api/bootstrap`, `/api/fco/players`, `/api/fco/players/:id`,
`/api/fco/dc/squad-builder`, `/api/fco/vn-prices`, `/img`) + phục vụ luôn
thư mục `public/`. Không cần VPS, không cần bật máy, không lộ IP của bạn.

## Cần biết trước (đọc 30 giây)

Worker chạy bằng IP của Cloudflare, và **không chạy được Python** nên lớp giả lập
TLS Chrome (`curl_cffi`) không còn. Đổi lại:

- ✅ Ẩn được IP nhà bạn hoàn toàn
- ✅ Máy bạn tắt vẫn chạy
- ⚠️ Request tới binhbecay mang chữ ký mạng của Cloudflare; nếu họ chặn dải IP
  datacenter thì sẽ ra 403/429 → xem mục «Nếu bị chặn» bên dưới

Toàn bộ header trình duyệt (UA Chrome 131, `sec-ch-ua`, `Referer`, `Origin`,
`Accept-Language`) đã được giả lập trong `src/worker.js`.

## Cách 1 — Cloudflare Worker (khuyến nghị)

### Bước 1: cài Node 18+ và đăng nhập

```bash
node -v            # phải >= 18
cd fco-worker
npm install        # cài wrangler đúng phiên bản
npx wrangler login # mở trình duyệt, bấm Allow
```

Không dùng được trình duyệt (máy remote) thì tạo API Token trong dashboard
(My Profile → API Tokens → Edit Cloudflare Workers) rồi:

```bash
export CLOUDFLARE_API_TOKEN=token_cua_ban
```

### Bước 2: deploy

```bash
npx wrangler deploy
```

Lần đầu nó hỏi tên miền con `workers.dev` → đặt gì cũng được, ví dụ `khanhlinh`.
Kết thúc sẽ in ra:

```
https://fco-squad-builder.khanhlinh.workers.dev
```

Đó là địa chỉ public của bạn. Mở là dùng được, gửi cho ai cũng được.

### Bước 3: kiểm tra

```bash
curl -s https://fco-squad-builder.khanhlinh.workers.dev/api/health
```

Kết quả mong đợi:

```json
{"worker":"ok","upstream":200,"ms":420,"kv":false}
```

`upstream: 200` = Worker gọi được nguồn. Nếu ra `403` / `429` → xem «Nếu bị chặn».

Sau đó mở trang, thử: tìm cầu thủ → xem chi tiết → Auto build → xem giá.
Lần đầu chậm vài giây (cache còn lạnh), lần 2 phải nhanh.

### Bước 4 (tuỳ chọn): gắn tên miền riêng

Dashboard → Workers & Pages → chọn worker → Settings → Domains & Routes →
Add → Custom domain → gõ `squad.tenmiencuaban.com` (tên miền phải đang dùng
Cloudflare). Xong, không cần sửa code.

## Cách 2 — Bị chặn IP Cloudflare thì dùng cách này

Cách này giữ nguyên bản Python (có `curl_cffi` giả lập TLS Chrome, request đi
bằng IP nhà bạn) nhưng vẫn có link public qua Cloudflare, không mở port, không
lộ IP ra ngoài.

```bash
# 1. Chạy server Python như cũ
cd squadlab-shield
pip install curl_cffi
python3 server.py --lan       # hoặc không cờ gì

# 2. Cài cloudflared (macOS)
brew install cloudflared

# 3. Mở đường hầm — in ra link https://xxx.trycloudflare.com
cloudflared tunnel --url http://127.0.0.1:8765
```

Link `trycloudflare.com` là public, dùng được trên điện thoại/4G. Nhược điểm:
máy phải bật, link đổi mỗi lần chạy (muốn cố định thì tạo Named Tunnel + tên miền).

## Nếu gặp lỗi

| Hiện tượng | Nguyên nhân | Cách xử |
|---|---|---|
| `Error 1102` / Worker exceeded CPU time | Gói Free chỉ cho 10 ms CPU; lần đầu dựng `bootstrap` (parse ~6 MB JSON) vượt hạn mức | Làm mục **KV** bên dưới, hoặc nâng Workers Paid (5$/tháng) |
| `/api/health` trả `upstream: 403` hoặc `429` | Nguồn chặn dải IP Cloudflare | Dùng Cách 2 (cloudflared) |
| `Error 1101` | Worker ném exception | Gửi mình log `npx wrangler tail` |
| Trang trắng, console báo 404 `/js/...` | Thiếu file trong `public/` | Deploy lại, xem log `Read N files from the assets directory` |
| `Authentication error` | Chưa login / token hết hạn | `npx wrangler login` lại |
| App báo «Không lấy được dữ liệu từ nguồn» | Nguồn đổi cấu trúc hoặc chặn | Mở `/api/health` xem mã `upstream` |

## KV — để không bao giờ dính lỗi 1102

Dựng sẵn payload `bootstrap` một lần, lưu vào KV, Worker chỉ đọc ra trả về
(gần như không tốn CPU).

```bash
# 1. Tạo namespace, copy id trả về
npx wrangler kv namespace create BOOT

# 2. Mở wrangler.toml, bỏ dấu # ở 3 dòng cuối và dán id vào
#    [[kv_namespaces]]
#    binding = "BOOT"
#    id = "id_vua_copy"

# 3. Dựng payload trên máy bạn (2 request, dùng IP nhà)
node scripts/warm.mjs          # tạo ra bootstrap.json

# 4. Đẩy lên KV
npx wrangler kv key put "bootstrap:v1" --path bootstrap.json --binding BOOT --remote

# 5. Deploy lại
npx wrangler deploy

# 6. Kiểm tra: /api/health phải hiện "kv": true
```

Dữ liệu mùa giải mới ra thì chạy lại bước 3–4 để cập nhật.

## Cấu trúc

```
fco-worker/
  wrangler.toml          cấu hình deploy
  src/worker.js          router + proxy + cache + giả lập header Chrome
  src/merge.js           bản dịch bootstrap() từ server.py
  scripts/warm.mjs       dựng bootstrap.json cho KV
  public/                giao diện (giữ nguyên, không sửa byte nào)
  tests/                 test cho hàm gộp dữ liệu
```

Chạy test (không gọi mạng):

```bash
node --test tests/merge.test.mjs
```

## Giới hạn gói Free

- 100.000 request/ngày — tool cá nhân dùng không hết
- 10 ms CPU/request — chỉ căng ở route `/api/bootstrap`
- Cache API: mỗi colo giữ riêng; request lặp lại trong 10 phút gần như tức thì

---

## Xem thêm

- `HUONG-DAN-GIT-CLOUDFLARE.md` — nối Git để push là tự deploy, và bộ khoá file lõi
- `AGENTS.md` — luật cho mọi AI agent làm việc trong repo này
