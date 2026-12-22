# HRM-Ops

Nhân sự & vận hành gọn: lịch làm việc, giao việc, hồ sơ nhân sự, chấm công, bốc xếp theo chuyến,
kiểm kê xe hàng (bóc tách phiếu cân bằng AI), lương nháp. Thiết kế: `HRM-Ops-thiet-ke.md` · mockup: `HRM-Ops-mockup.html`.

- `backend/` — Go 1.26, chi, pgx, goose; build thành 1 file chạy có nhúng giao diện
- `frontend/` — React 18 + TypeScript + Vite + Ant Design / antd-mobile, PWA

## Cổng

| Dịch vụ | Cổng |
|---|---|
| Backend API | 5100 |
| Frontend dev (Vite) | 5200 |
| PostgreSQL | 5300 |
| Caddy HTTP / HTTPS (prod) | 5400 / 5443 |

(Máy dev đã có dự án khác dùng 5432/6379/8080… nên dùng dải riêng.)

## Chạy dev

```bash
cp .env.example .env
make db        # PostgreSQL 16 trong Docker, cổng 5300
make be        # http://localhost:5100 — tự chạy migration, tạo user admin
make fe        # http://localhost:5200
```

Tài khoản admin khai báo trong `.env` (file config):

| Biến | `.env` (dev) | `.env.example` (mặc định prod) | Ý nghĩa |
|---|---|---|---|
| `ADMIN_USERNAME` | `admin` | `admin` | Tên đăng nhập |
| `ADMIN_PASSWORD` | `Admin@2026` | `admin123` | Mật khẩu |
| `ADMIN_MUST_CHANGE_PW` | `false` | `true` | Bắt đổi mật khẩu ở lần đăng nhập đầu |
| `ADMIN_SYNC` | `true` | `false` | `true`: mỗi lần khởi động đặt lại mật khẩu / mở khóa / gán vai trò ADMIN theo `.env` (quên mật khẩu thì sửa file rồi khởi động lại). `false`: chỉ tạo khi DB chưa có người dùng nào |

Trên server nên để `ADMIN_SYNC=false` sau lần chạy đầu và đổi mật khẩu trong app.

## Bóc tách phiếu cân bằng Claude

`EXTRACTOR=none` (mặc định trong `.env.example`): không gọi AI, phiếu tạo trống để nhập tay.
Để bật: `EXTRACTOR=llm`, `LLM_MODEL=claude-opus-5-6` và thông tin xác thực:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

Trên server dùng `LLM_API_KEY` (hoặc `ANTHROPIC_API_KEY`) trong `.env`. Claude Opus 5.6 yêu cầu tổ chức
Anthropic bật lưu dữ liệu 30 ngày. Có bật fallback phía máy chủ khi model từ chối yêu cầu.

## Kiểm thử

```bash
make test      # unit test Go + typecheck & vitest frontend
make e2e       # XÓA SẠCH DB dev (5300) → Playwright dựng dữ liệu bằng giao diện + chạy nghiệp vụ (cần be + fe đang chạy)
```

Lần đầu chạy e2e: `cd frontend && npx playwright install chromium`.
Kiểm tra bố cục mọi màn (tràn khung, ô hẹp, nhãn bẻ dòng): `cd frontend && npx playwright test --project=layout` → ảnh ở `frontend/e2e-shots/layout/`.

## Gợi ý nội dung & các tính năng v0.3

- Mọi ô chữ / mô tả có gợi ý (mẫu + đã dùng gần đây). Sửa mẫu ở **1007 – Mẫu nội dung gợi ý** hoặc bấm “+ Lưu nội dung này làm mẫu” ngay trong ô.
- Bật / tắt gợi ý cho từng trường Meta CRUD ở 1004 (cột “Gợi ý”).
- Chấm công GPS: khai báo điểm ở **1107**, tham số `ATT_GEO_MODE` (OFF / WARN / BLOCK) ở 1005.
- Quỹ phép năm, cảnh báo hợp đồng / giấy tờ / sinh nhật, xác nhận phiếu lương, checklist việc: xem mục 17 trong `HRM-Ops-thiet-ke.md`.

## Build & triển khai

```bash
make build     # backend/bin/hrm-ops (đã nhúng giao diện + migration)
make docker    # image production
make up        # db + app + caddy (đặt DOMAIN, JWT_SECRET, COOKIE_SECURE=true trong .env)
```

Sao lưu: `deploy/backup.sh` (pg_dump + file ảnh, giữ 14 bản) — đặt cron hằng đêm.
