# HRM-Ops

Nhân sự & vận hành gọn: lịch làm việc, giao việc, hồ sơ nhân sự, chấm công, bốc xếp theo chuyến,
kiểm kê xe hàng (bóc tách phiếu cân bằng AI), lương nháp. Chia hai khối **HRM** và **Kho**, bật / tắt được từng phân hệ. Thiết kế: `HRM-Ops-thiet-ke.md` · mockup: `HRM-Ops-mockup.html`.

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

## Nhận ảnh phiếu cân tự động từ Zalo OA

Luồng chính thức:

1. Tạo Zalo Official Account và bật webhook cho ảnh người dùng gửi.
2. Đặt webhook URL thành `https://ten-mien/api/zalo/webhook`.
3. Cấu hình `ZALO_APP_ID` và `ZALO_OA_SECRET_KEY` lấy từ thiết lập webhook của ứng dụng OA
   (OA Secret Key, không phải App Secret) để xác thực chữ ký.
4. Server xác thực sự kiện `user_send_image`, tải URL ảnh đính kèm, khử trùng SHA-256, lưu
   `source=ZALO` và đưa vào worker bóc tách như ảnh chụp trực tiếp.

## Phiếu cân: trừ lồ, duyệt cuối ngày, hạch toán

Quy trình: **lái xe chụp phiếu (1501)** → **quản lý duyệt cuối ngày (1505)** → **kế toán xuất bảng kê & chốt kỳ (1506)**.

- **1507 Công ty / đối tác cân**: mỗi công ty có cách trừ lồ mặc định (số lồ × kg/lồ, % khối lượng, hoặc không trừ),
  đơn giá mặc định và “Tên khác trên phiếu” (cách nhau `;`) để tự nhận công ty từ tên in trên phiếu.
- **Vai trò `DRIVER` (Lái xe)**: chỉ chụp/gửi ảnh và thấy ảnh của mình; khai số lồ khi gửi hoặc bổ sung sau (trước khi duyệt).
- **Chống gửi trùng**: ảnh y hệt ảnh đã gửi (cùng sha256) bị từ chối ngay; chụp lại cùng phiếu (cùng mã phiếu) thì phiếu sau bị lỗi cứng “trùng phiếu”.
- **Công thức**: trừ lồ (kg) = số lồ × kg/lồ · KL sau trừ lồ = KL hàng − trừ lồ · tiền lồ = trừ lồ × đơn giá ·
  thành tiền sau trừ lồ = thành tiền gốc (in trên phiếu, hoặc KL × đơn giá) − tiền lồ.
- **1505**: sửa nhanh công ty / số lồ / kg/lồ / đơn giá ngay trên bảng; duyệt các phiếu đã chọn hoặc “Duyệt tất cả” (phiếu lỗi / chưa có công ty được bỏ qua kèm lý do).
- **1506**: tổng hợp theo công ty, Excel (Tổng hợp + Chi tiết có dòng cộng + mỗi công ty một sheet). **Chỉ chốt được khi mọi phiếu trong khoảng ngày đã duyệt**
  (không còn phiếu chờ duyệt, ảnh đang bóc tách, phiếu chưa gán công ty). Phiếu đã chốt không vào kỳ khác; hủy chốt cần lý do.
- Ngày của phiếu = ngày giờ cân trên phiếu, chưa có thì lấy lúc gửi ảnh.

## Thời vụ, xuất bán hàng và công nợ

- **1108 / 1605**: chấm công, số kg và trả lương cho người làm thời vụ không có tài khoản.
- **2001 / 2002**: phiếu xuất bán (bao × kg/bao × đơn giá) và công nợ từng khách. Chi tiết: mục 20–21 trong `HRM-Ops-thiet-ke.md`.
- **2003–2011**: bán hàng nhiều ngành (sỉ, tạp hóa, quán cà phê, quần áo), có trừ kho. Hướng dẫn: [docs/huong-dan-ban-hang.md](docs/huong-dan-ban-hang.md).

## Bật / tắt phân hệ (1008)

Màn **1008** (vai trò ADMIN) bật / tắt cả khối hoặc từng phân hệ, có hiệu lực ngay, không cần khởi động lại:

| Khối | Phân hệ | Code |
|---|---|---|
| HRM | 11 Chấm công · 12 Nhân sự · 13 Lịch & công việc · 16 Lương | `backend/internal/hrm/`, `frontend/src/features/hrm/` |
| Kho | 14 Bốc xếp · 15 Kiểm kê xe hàng · 17 Kho (WMS) · 20 Bán hàng | `backend/internal/kho/`, `frontend/src/features/kho/` |
| Hệ thống | 10 (luôn bật) | `backend/internal/system/`, … |

- Tắt = ẩn menu, API trả 403 `MODULE_DISABLED`, dừng bóc tách phiếu cân (ảnh chờ được xử lý khi bật lại). Dữ liệu và phân quyền giữ nguyên.
- 16 Lương cần 11 Chấm công: tắt 11 thì 16 dừng theo.
- Tắt 12 mà phân hệ khác còn cần nhân viên thì 1201 / 1203 / 1204 vẫn mở, nằm ở nhóm “Danh mục dùng chung”.
- Tắt Lương: chuyến bốc xếp mới chỉ trả tiền mặt; dòng “vào lương” còn nợ chi được ở 1404.
- Tắt Bốc xếp: tiền chuyến đã xác nhận trước đó và chưa trả vẫn vào bảng lương.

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

## Trung tâm thông báo v0.4

- Màn **1009 – Trung tâm thông báo**: thông báo cá nhân, mức độ ưu tiên, liên kết thẳng tới nghiệp vụ và đánh dấu đã đọc.
- Khi giao/cập nhật việc, người nhận được thông báo ứng với tài khoản đã liên kết nhân viên.
- Số thông báo chưa đọc xuất hiện trên menu và làm mới cùng chu kỳ badge hằng phút.

## CRM & đề nghị mua hàng v0.6

- **CRM (18)**: 1801 danh bạ khách hàng; 1802 pipeline Kanban kéo thả, dự báo doanh thu có trọng số, điểm ưu tiên giải thích được và lịch chăm sóc.
- **Mua hàng (19)**: 1901 đề nghị mua và phê duyệt; 1904 danh mục nhà cung cấp; 1903 ghi nhận, so sánh báo giá và chọn một nhà cung cấp; 1902 lập đơn từ báo giá được chọn, phát hành và theo dõi nhận từng phần; 1905 đối chiếu hóa đơn với đơn đặt hàng và hàng đã nhận.
- Giá báo không được vượt ngân sách ước tính đã duyệt. Phiếu nhận chỉ ghi tiến độ và mã chứng từ WMS tham chiếu; không đồng bộ hay hạch toán tồn kho.
- Hóa đơn vượt số lượng đặt/đã nhận hoặc khác đơn giá được lưu ở trạng thái ngoại lệ để xử lý; hệ thống không tự tạo bút toán hay thanh toán. Migration 00025 thêm 1905 và dữ liệu hóa đơn; tính năng không thay đổi tồn kho.
- Hai module bật/tắt được trong **1008**. Migration 00022–00025 thêm quyền riêng cho 1902–1905; không đổi quyền HR/lương.

## Bản thử qua Cloudflare

Chạy một bản riêng (DB trống, ảnh, mật khẩu riêng) và mở link HTTPS tạm thời. Chỉ nhập dữ liệu giả. Mật khẩu nằm trong `deploy/.env.thu` (không commit).

```bash
make thu         # bật và in link
make thu-link    # xem lại link (đổi sau mỗi lần bật lại tunnel)
make thu-off     # tắt, giữ dữ liệu thử
```

Dùng image `hrm-ops:latest`, nên chạy `make docker` trước nếu vừa sửa code.

## Build & triển khai

```bash
make build     # backend/bin/hrm-ops (đã nhúng giao diện + migration)
make docker    # image production
make up        # db + app + caddy (đặt DOMAIN, JWT_SECRET, COOKIE_SECURE=true trong .env)
```

Sao lưu: `deploy/backup.sh` (pg_dump + file ảnh, giữ 14 bản) — đặt cron hằng đêm.

## Gọi thoại, gọi video

Có sẵn trong tin nhắn riêng, cần mở app qua HTTPS. Hai máy cùng Wi-Fi thường gọi được ngay. Hai máy ở hai mạng khác nhau, nhất là 4G, cần một máy chủ chuyển tiếp (TURN). Chọn một trong hai cách, đặt biến trong `.env` rồi khởi động lại:

- **Cloudflare Realtime TURN** (không phải dựng máy chủ, tính tiền theo dung lượng): vào Cloudflare, mục Realtime › TURN Server, tạo khóa, rồi đặt `CF_TURN_KEY_ID`, `CF_TURN_KEY_SECRET`. Bản thử trên Phà dùng biến bí mật `THU_CF_TURN_KEY_ID`, `THU_CF_TURN_KEY_SECRET`.
- **coturn tự dựng** (cần máy có IP công khai, mở cổng 3478 và dải cổng chuyển tiếp): chạy coturn với `--use-auth-secret --static-auth-secret=<bí mật>`, rồi đặt `RTC_TURN=turn:<địa chỉ>:3478?transport=udp,turn:<địa chỉ>:3478?transport=tcp` và `RTC_TURN_SECRET=<bí mật>`.

Lúc khởi động, nhật ký báo "chưa có máy chủ TURN" nếu chưa đặt. Cuộc gọi có người nghe mà không nối được thì nhật ký có dòng "gọi không nối được": `chung=1` là hai máy chung một mạng (thường do Wi-Fi chặn các máy liên lạc với nhau), `kia={}` là chưa nhận được địa chỉ của máy kia, `guihong` khác 0 là lời bắt tay gửi lỗi. Kiểm thử: `npx playwright test --project=call`; có TURN thì thêm `E2E_RELAY=1` để thử riêng đường chuyển tiếp.
