# HRM-Ops — Tài liệu thiết kế hệ thống

> Hệ thống quản lý nhân sự & vận hành gọn (ERP/CRM mini): lịch làm việc, giao việc, hồ sơ nhân sự, chấm công, bốc xếp theo chuyến, kiểm kê xe hàng (bóc tách phiếu cân), lương nháp.
> Phiên bản: 0.4 (bổ sung CRM, mua hàng và thông báo) · Ngày: 28/12/2026
> Nguyên tắc: **làm nhanh, ít hạ tầng, mọi màn CRUD đơn giản dựng từ khai báo DB (SEARCH/SEARCHFLD), chỉ code tay những màn có nghiệp vụ riêng.**

---

## Mục lục

1. [Tóm tắt yêu cầu](#1-tóm-tắt-yêu-cầu)
2. [Quyết định mặc định đã chốt](#2-quyết-định-mặc-định-đã-chốt)
3. [Kiến trúc & công nghệ](#3-kiến-trúc--công-nghệ)
4. [Danh mục tính năng & mã](#4-danh-mục-tính-năng--mã)
5. [Phân quyền](#5-phân-quyền)
6. [Cơ chế SEARCH / SEARCHFLD (CRUD dựng từ DB)](#6-cơ-chế-search--searchfld-crud-dựng-từ-db)
7. [Nghiệp vụ từng phân hệ](#7-nghiệp-vụ-từng-phân-hệ)
8. [Mô hình dữ liệu](#8-mô-hình-dữ-liệu)
9. [Migration](#9-migration)
10. [API](#10-api)
11. [Cấu trúc source & môi trường dev](#11-cấu-trúc-source--môi-trường-dev)
12. [Triển khai (deploy)](#12-triển-khai-deploy)
13. [Kế hoạch thực hiện](#13-kế-hoạch-thực-hiện)
14. [Rủi ro & việc cần khách cung cấp](#14-rủi-ro--việc-cần-khách-cung-cấp)
15. [Thay đổi so với bản thiết kế 0.1 khi triển khai](#15-thay-đổi-so-với-bản-thiết-kế-01-khi-triển-khai)
16. [Kiểm thử](#16-kiểm-thử)
17. [Tính năng bổ sung (tham khảo các hệ thống hiện có)](#17-tính-năng-bổ-sung-tham-khảo-các-hệ-thống-hiện-có)
18. [Tách khối HRM / Kho và bật / tắt phân hệ](#18-tách-khối-hrm--kho-và-bật--tắt-phân-hệ)
19. [CRM và đề nghị mua hàng](#19-crm-và-đề-nghị-mua-hàng)

---

## 1. Tóm tắt yêu cầu

| # | Yêu cầu | Phân hệ | Cách làm |
|---|---|---|---|
| 1 | Lịch làm việc từng người, xem được việc giao trong ngày | 13 – Lịch & công việc | Màn riêng (lịch tháng/tuần + panel ngày) |
| 2 | Giao việc | 13 – Lịch & công việc | Màn riêng (danh sách + Kanban) |
| 3 | Quản lý hồ sơ nhân sự | 12 – Nhân sự | **Meta CRUD** (SEARCH/SEARCHFLD) |
| 4 | Tính lương nháp | 16 – Lương | Màn riêng + tham số qua Meta CRUD |
| 5 | Tiền bốc/xuống hàng theo chuyến | 14 – Bốc xếp | Màn riêng (chuyến + chia tiền) |
| 6 | Kho | 17 – Kho | Dùng hệ thống kho hiện có, chỉ làm liên kết |
| 7 | Chấm công / điểm danh hằng ngày, khai báo bù, người khác duyệt | 11 – Chấm công | Màn riêng |
| 8 | Phân quyền theo tính năng, tính năng có mã (1101…) để tìm nhanh | 10 – Hệ thống | RBAC theo mã + ô tìm mã (Ctrl+K) |
| 9 | Khai báo SEARCH (SQL) + SEARCHFLD (trường) để dựng view CRUD | 10 – Hệ thống | Engine Meta CRUD |
| 10 | Bóc tách phiếu hàng của lái xe (mã cân, thành tiền, biển số…) → kiểm kê xe hàng | 15 – Kiểm kê xe hàng | Upload ảnh → AI bóc tách → người soát → xác nhận |

---

## 2. Quyết định mặc định đã chốt

Các đề xuất dưới đây được coi là **đã chấp nhận** (theo yêu cầu). Nếu thực tế khác thì sửa ở cấu hình/tham số, không phải sửa kiến trúc.

| Chủ đề | Quyết định |
|---|---|
| Ngôn ngữ | **Go 1.26 (backend) + React 18 + TypeScript (frontend)** — Go 1.26 do các thư viện (pgx 5.13, Anthropic SDK) yêu cầu |
| CSDL | **PostgreSQL 16** |
| Kiểu kiến trúc | Modular monolith: 1 backend, 1 frontend, build thành **1 file chạy** (Go nhúng sẵn bản build React) |
| UI kit | Ant Design 5 (bảng, form, lịch, drawer có sẵn → làm nhanh) |
| Điểm danh | Hai cách song song: **tổ trưởng điểm danh hàng loạt** cho tổ + **nhân viên tự khai báo** trên điện thoại. Mọi thay đổi sau ngày làm việc phải qua **chấm công bù → duyệt** |
| Người duyệt chấm công bù | Quản lý trực tiếp (`manager_id` trong hồ sơ). Không có thì người có quyền 1103 trong phòng ban |
| Đơn vị công | 1 ngày = 1 công, nửa ngày = 0,5 công; OT tính theo giờ |
| Tiền bốc xếp | Đơn giá theo **loại hàng × chiều (nhập/xuất) × đơn vị (tấn / kiện / chuyến)**, chia cho đội theo **chia đều** (mặc định) hoặc **theo tỷ lệ** |
| Chi trả bốc xếp | Hai cách: **trả ngay (tiền mặt)** hoặc **cộng vào lương nháp**. Một dòng chỉ được trả một lần |
| Bóc tách phiếu cân | Dùng **AI đọc ảnh (vision LLM)** qua API, trả JSON có độ tin cậy; **luôn có bước người soát** trước khi vào dữ liệu chính thức |
| Lương | Là **bảng nháp** để kế toán kiểm tra và xuất Excel; không tính thuế TNCN ở giai đoạn 1; tỷ lệ bảo hiểm là **tham số**, không gắn cứng |
| Kho | Không làm lại. Giai đoạn 1: liên kết mở hệ thống kho + lưu số phiếu kho trên chuyến hàng. Giai đoạn 2: đồng bộ qua API |
| Mã tính năng | 4 chữ số: **2 số đầu = phân hệ, 2 số sau = tính năng** (1101 = Điểm danh) |
| Xóa dữ liệu | Xóa mềm (`deleted_at`) cho mọi bảng nghiệp vụ |
| Mobile | **Một codebase React, hai bố cục**: màn ≥ 761px dùng bố cục desktop (AntD), ≤ 760px dùng bố cục app (antd-mobile). Cài lên màn hình chính dạng **PWA**, không cần lên App Store / CH Play |
| Ngôn ngữ giao diện | Tiếng Việt; dữ liệu ngày giờ theo giờ Việt Nam (Asia/Ho_Chi_Minh) |
| Cổng | Máy dev đã có dự án khác dùng cổng mặc định nên dùng dải riêng: **5100 backend · 5200 frontend (Vite dev) · 5300 PostgreSQL · 5400/5443 Caddy HTTP/HTTPS** (cổng sau tăng dần nếu cần thêm) |
| Nơi chạy | Docker Compose trên 1 server (app + PostgreSQL), HTTPS qua reverse proxy |

### Vì sao chọn Go + React thay vì Java + React

| Tiêu chí | Go | Java (Spring Boot) |
|---|---|---|
| Thời gian dựng khung | Nhanh, ít cấu hình | Nhiều cấu hình, annotation |
| Đóng gói | 1 file nhị phân ~20–30 MB, nhúng luôn frontend | JAR + JVM |
| RAM khi chạy | ~30–80 MB | ~300 MB+ |
| SQL động (cần cho SEARCH/SEARCHFLD) | Viết trực tiếp với `pgx`, dễ kiểm soát | Phải lách JPA hoặc dùng JdbcTemplate |
| Phù hợp dữ liệu ít, cần nhanh | ✔ | Thừa sức, nặng nề hơn cần thiết |

---

## 3. Kiến trúc & công nghệ

```mermaid
flowchart LR
  subgraph Client
    W[Web desktop<br/>React + AntD]
    M[Mobile web<br/>điểm danh, chụp phiếu]
  end
  subgraph Server["Server (Docker Compose)"]
    P[Caddy / Nginx<br/>HTTPS]
    A[hrm-ops<br/>Go binary<br/>API + SPA nhúng]
    J[Worker bóc tách<br/>goroutine pool]
    D[(PostgreSQL 16)]
    F[/Thư mục file<br/>ảnh phiếu, giấy tờ/]
  end
  AI[(Vision LLM API)]
  WMS[(Hệ thống kho<br/>hiện có)]
  W --> P --> A
  M --> P
  A --> D
  A --> F
  A --> J --> AI
  J --> D
  A -. liên kết / API .-> WMS
```

### Backend (Go)

| Thành phần | Thư viện | Ghi chú |
|---|---|---|
| HTTP router | `go-chi/chi v5` | Nhẹ, middleware rõ ràng |
| DB driver | `jackc/pgx v5` | Dùng trực tiếp cho Meta CRUD (SQL động) |
| Query cố định | `pgx` trực tiếp | **Không dùng sqlc** (bản 0.1 dự kiến dùng): số màn riêng ít, viết SQL tay trong từng package nhanh hơn, bớt một bước sinh code |
| Migration | `pressly/goose v3` | File `.sql`, nhúng vào binary, chạy khi khởi động |
| Auth | `golang-jwt/jwt v5` + `bcrypt` | Access token 15 phút, refresh token cookie HttpOnly 7 ngày |
| Excel | `xuri/excelize v2` | Xuất bảng công, bảng lương, import hồ sơ |
| Log | `log/slog` (chuẩn) | JSON log |
| Validate | Kiểm tra tay trong handler + CHECK constraint ở DB | Không dùng validator v10 |
| Ảnh | `disintegration/imaging` | Xoay theo EXIF, thu nhỏ trước khi gửi AI |
| Hot reload (dev) | `go run` (tùy chọn `air`) | |
| AI bóc tách | `anthropics/anthropic-sdk-go/v2` | Claude vision, structured outputs |

### Frontend (React)

| Thành phần | Thư viện |
|---|---|
| Build | Vite 5 + TypeScript |
| UI | Ant Design 5 (+ `@ant-design/icons`) |
| Gọi API, cache | TanStack Query v5 |
| Router | React Router v6 |
| Ngày giờ | dayjs (locale `vi`) |
| Form động (Meta CRUD) | AntD Form sinh từ SEARCHFLD |
| Giao diện mobile | `antd-mobile` 5 (TabBar, List, SwipeAction, Calendar) cho bố cục điện thoại |
| Cài như app | `vite-plugin-pwa` (manifest, icon, service worker) |

---

## 4. Danh mục tính năng & mã

**Quy tắc mã:** `PPFF`. `PP` = phân hệ, `FF` = tính năng. Mã không bao giờ đổi, không tái sử dụng. Tính năng bỏ đi thì `is_active = false`.

**Tìm nhanh:** ô "Nhập mã" trên thanh trên cùng hoặc **Ctrl+K**:
- Gõ `1101` + Enter → mở thẳng màn Điểm danh.
- Gõ chữ (`luong`, `cham cong`) → tìm theo tên, không dấu cũng được.
- Chỉ hiện tính năng người dùng **có quyền xem**.
- Mã cũng hiện cạnh tên trên menu và trên tiêu đề mỗi màn, để người dùng học dần.

| Mã | Tên tính năng | Loại màn | Ghi chú |
|---|---|---|---|
| **10** | **Hệ thống** | | |
| 1001 | Người dùng | Meta CRUD | Gắn tài khoản ↔ nhân viên |
| 1002 | Vai trò & phân quyền | Màn riêng | Ma trận vai trò × tính năng × thao tác |
| 1003 | Danh mục tính năng | Meta CRUD | Mã, tên, phân hệ, đường dẫn |
| 1004 | Khai báo SEARCH / SEARCHFLD | Màn riêng | Soạn SQL, khai trường, xem trước |
| 1005 | Tham số hệ thống | Meta CRUD | |
| 1006 | Nhật ký thao tác | Meta CRUD (chỉ xem) | |
| 1007 | Mẫu nội dung gợi ý | Meta CRUD | Mẫu câu cho mọi ô chữ/mô tả *(thêm v0.3, mục 17.1)* |
| 1008 | Bật / tắt phân hệ | Màn riêng | Theo khối HRM / Kho, từng phân hệ, hoặc từng màn *(mục 18)* |
| 1010 | Sổ Excel dự phòng | Màn riêng | Tải sổ ghi tạm khi web ngừng, nạp lại theo lô, dò trùng *(mục 18)* |
| **11** | **Chấm công** | | |
| 1101 | Điểm danh hằng ngày | Màn riêng | Tổ trưởng điểm hàng loạt / nhân viên tự khai |
| 1102 | Khai báo chấm công bù | Màn riêng | Tạo đơn bù |
| 1103 | Duyệt chấm công bù | Màn riêng | Duyệt / từ chối |
| 1104 | Bảng công tháng | Màn riêng | Xuất Excel |
| 1105 | Ca làm việc | Meta CRUD | |
| 1106 | Khóa kỳ công | Màn riêng | Khóa xong không sửa / bù được nữa |
| 1107 | Điểm chấm công (GPS) | Meta CRUD | Tọa độ + bán kính cho vào ca bằng điện thoại *(thêm v0.3, mục 17.2)* |
| 1108 | Chấm công thời vụ | Màn riêng | Người không có tài khoản: công, số kg, OT, ghi chú từng ngày *(mục 20)* |
| **12** | **Nhân sự** | | |
| 1201 | Hồ sơ nhân sự | Meta CRUD | + import Excel |
| 1202 | Hợp đồng lao động | Meta CRUD | |
| 1203 | Phòng ban | Meta CRUD | Có cây cha–con |
| 1204 | Chức vụ | Meta CRUD | |
| 1205 | Xem thông tin nhạy cảm | Quyền (không có màn) | CCCD, tài khoản ngân hàng, lương cơ bản |
| 1206 | Giấy tờ nhân sự | Meta CRUD | File đính kèm, ngày hết hạn |
| **13** | **Lịch & công việc** | | |
| 1301 | Lịch làm việc | Màn riêng | Ca + việc + chấm công theo ngày |
| 1302 | Giao việc | Màn riêng | Danh sách + Kanban |
| 1303 | Việc của tôi | Màn riêng | Dạng gọn cho điện thoại |
| 1304 | Xếp ca | Màn riêng | Xếp ca hàng loạt theo tuần |
| **14** | **Bốc xếp** | | |
| 1401 | Chuyến hàng | Màn riêng | Đội bốc xếp, chia tiền |
| 1402 | Đơn giá bốc xếp | Meta CRUD | Có hiệu lực từ–đến |
| 1403 | Tổng hợp tiền bốc xếp | Màn riêng | Theo người / kỳ |
| 1404 | Chi trả bốc xếp | Màn riêng | Trả ngay / chuyển sang lương |
| 1405 | Loại hàng | Meta CRUD | Danh mục loại hàng cho bảng giá & chuyến *(thêm khi triển khai)* |
| **15** | **Kiểm kê xe hàng** | | |
| 1501 | Tải phiếu & bóc tách | Màn riêng | Kéo thả nhiều ảnh, chụp từ điện thoại |
| 1502 | Soát & xác nhận phiếu | Màn riêng | Ảnh bên trái, dữ liệu bên phải |
| 1503 | Danh sách xe hàng | Meta CRUD (chỉ xem + lọc) | |
| 1504 | Báo cáo xe hàng theo ngày | Màn riêng | Tổng xe, tổng tấn, tổng tiền |
| **16** | **Lương** | | |
| 1601 | Tham số lương | Meta CRUD | Ngày công chuẩn, hệ số OT, tỷ lệ BH… |
| 1602 | Phụ cấp & khấu trừ | Meta CRUD | Tạm ứng, phụ cấp cố định |
| 1603 | Bảng lương nháp | Màn riêng | Tính, xem, khóa, xuất Excel |
| 1604 | Phiếu lương | Màn riêng | Từng người, in / xem trên điện thoại |
| 1605 | Lương thời vụ | Màn riêng | Tính theo khoảng ngày bất kỳ, trả từng người, hủy phiếu *(mục 20)* |
| **17** | **Kho** (hệ thống kho hiện có) | | |
| 1701 | Mở hệ thống kho | Liên kết | Phần mềm kho bên ngoài; ẩn khi chưa khai `WMS_URL`, bật lại ở 1003 |
| 1711 | Tồn kho | Màn riêng | Theo mặt hàng, lô, vị trí; quét mã để tra; xuất Excel |
| 1712 | Nhập kho | Màn riêng | Phiếu nhập, nhập tồn đầu kỳ từ Excel, in tem |
| 1713 | Xuất kho | Màn riêng | Tự chia lô theo FIFO / LIFO / FEFO |
| 1714 | Chuyển kho | Màn riêng | Giữa các vị trí hoặc giữa các kho |
| 1715 | Kiểm kê | Màn riêng | Đếm theo kệ, ô; quét mã; chênh lệch và giá trị; xuất Excel |
| 1716 | Quét nhanh | Màn riêng | Một ô quét cho phiếu, hàng, lô, serial, vị trí |
| 1719 | Sơ đồ kho | Màn riêng | Mặt bằng 2D và 3D: mức đầy, tìm và quét hàng; vẽ, sắp kệ, phòng, cửa trên máy tính |
| 1717 | Kho & vị trí | Màn riêng | Khu, kệ, ô; sức chứa; tem QR |
| 1718 | Mặt hàng kho | Màn riêng | Theo dõi lô / serial, quy cách cất |
| **18** | **CRM** | | |
| 1801 | Khách hàng | Màn riêng | Danh bạ khách hàng |
| 1802 | Cơ hội & chăm sóc | Màn riêng | Pipeline, dự báo và hoạt động follow-up |
| **19** | **Mua hàng** | | |
| 1901 | Đề nghị mua hàng | Màn riêng | Đề nghị nội bộ, gửi duyệt, thông báo kết quả |
| 1902 | Đơn đặt hàng & nhận hàng | Màn riêng | Lập từ đề nghị đã duyệt, phát hành, nhận từng phần và lưu số chứng từ WMS |
| 1903 | So sánh báo giá | Màn riêng | Lưu nhiều báo giá theo đề nghị, so sánh giá/điều kiện và chọn một báo giá |
| 1904 | Danh mục nhà cung cấp | Màn riêng | Thông tin liên hệ, mã số thuế, điều khoản mặc định; ngừng/kích hoạt thay vì xóa |
| 1905 | Đối chiếu hóa đơn nhà cung cấp | Màn riêng | Đối chiếu số lượng với đơn đặt hàng/hàng đã nhận và đơn giá với PO; sai lệch được lưu thành ngoại lệ |

---

## 5. Phân quyền

### 5.1 Mô hình

- **Người dùng → nhiều vai trò → mỗi vai trò có quyền trên từng mã tính năng.**
- Mỗi quyền gồm **6 thao tác** + **phạm vi dữ liệu**:

| Ký hiệu | Thao tác | Ý nghĩa |
|---|---|---|
| V | Xem | Thấy menu, mở màn, đọc dữ liệu |
| A | Thêm | |
| E | Sửa | |
| D | Xóa | Xóa mềm |
| P | Duyệt | Duyệt chấm công bù, khóa kỳ, xác nhận phiếu, khóa bảng lương |
| X | Xuất | Xuất Excel |

| Phạm vi | Ý nghĩa |
|---|---|
| `SELF` | Chỉ dữ liệu của bản thân |
| `DEPT` | Dữ liệu phòng ban mình (gồm phòng ban con) |
| `ALL` | Toàn bộ |

- Một người có nhiều vai trò thì **lấy hợp quyền** (thao tác OR, phạm vi lấy rộng nhất).
- **Nhóm quyền** chính là vai trò. Gán cho từng người (1001 hoặc nút **Thành viên** ở 1002), hoặc cho cả phòng ban gồm phòng con (`sys_dept_role`): vào phòng tự có quyền, rời phòng tự mất.
- **Quyền riêng từng người** (`sys_user_feature`, tab **Từng người** ở 1002) đè lên quyền nhóm ở từng thao tác và phạm vi: trống = theo nhóm, true = cấp thêm, false = chặn. Người thuộc ADMIN không đặt được quyền riêng.
- View `v_user_role` (ai ở nhóm nào), `v_user_role_perm` (hợp quyền nhóm), `v_user_perm` (quyền có hiệu lực). Code cần biết ai có quyền gì thì đọc `v_user_perm`, không tự nối `sys_user_role`.
- Chống tự nâng quyền: người không thuộc ADMIN mà được giao 1002 thì không sửa được quyền riêng của mình, nhóm mình đang ở, nhóm ADMIN, và chỉ cấp riêng được thao tác mình đang có. Luôn phải còn ít nhất một ADMIN đang dùng.
- Quyền được nạp vào bộ nhớ khi đăng nhập (`/api/me`), kiểm tra **ở backend cho mọi API** (frontend chỉ ẩn/hiện nút).

### 5.2 Vai trò mặc định

| Vai trò | Mô tả | Quyền chính |
|---|---|---|
| `ADMIN` | Quản trị hệ thống | Tất cả, `ALL` |
| `HR` | Nhân sự | 12xx đầy đủ (gồm 1205), 11xx đầy đủ, 13xx, 1601–1602 xem/sửa, `ALL` |
| `MANAGER` | Quản lý / tổ trưởng | 1101 (V,A,E), 1103 (V,P), 1301–1304, 1401 (V,A,E), `DEPT` |
| `ACCOUNTANT` | Kế toán | 14xx, 15xx (V,P,X), 16xx đầy đủ, 1104 (V,X), `ALL` |
| `DISPATCH` | Điều phối / thủ kho | 1401–1402, 1501–1504 (V,A,E,P), 17xx, `ALL` |
| `EMPLOYEE` | Nhân viên | 1101 (tự khai), 1102, 1301, 1303, 1604, `SELF` |

### 5.3 Quyền mức trường

- Trường đánh dấu `is_sensitive = true` trong SEARCHFLD (CCCD, số tài khoản, lương cơ bản…) chỉ trả về cho người có quyền **1205 (V)**.
- Người không có quyền: **backend không trả giá trị** (không chỉ ẩn trên giao diện).

---

## 6. Cơ chế SEARCH / SEARCHFLD (CRUD dựng từ DB)

### 6.1 Ý tưởng

Mỗi màn CRUD đơn giản = **1 dòng `sys_search`** (câu SQL lấy dữ liệu + bảng gốc để ghi) + **n dòng `sys_searchfld`** (mỗi trường hiện ở đâu, nhập bằng gì, lọc thế nào).
Frontend có **một component duy nhất `<CrudView code="1201" />`** đọc khai báo và tự dựng:

- Thanh lọc (các trường `filter_show`)
- Lưới dữ liệu có phân trang, sắp xếp (các trường `list_show`)
- Drawer thêm / sửa (các trường `form_show`, chia nhóm, bắt buộc, chỉ đọc)
- Nút Xuất Excel, Xóa — theo quyền

Thêm màn CRUD mới = **thêm dữ liệu khai báo, không cần build lại code**.

### 6.2 Bảng khai báo

```sql
CREATE TABLE sys_search (
  code            varchar(20) PRIMARY KEY,      -- thường = mã tính năng, vd '1201'
  feature_code    varchar(4)  NOT NULL REFERENCES sys_feature(code),
  title           varchar(200) NOT NULL,
  sql_text        text        NOT NULL,         -- câu SELECT lấy dữ liệu cho lưới
  base_table      varchar(63),                  -- bảng ghi khi thêm/sửa/xóa (NULL = chỉ xem)
  pk_field        varchar(63) NOT NULL DEFAULT 'id',
  default_order   varchar(200) DEFAULT 'id DESC',
  page_size       int         NOT NULL DEFAULT 50,
  scope_emp_field varchar(63),                  -- cột trong kết quả dùng lọc phạm vi SELF
  scope_dept_field varchar(63),                 -- cột trong kết quả dùng lọc phạm vi DEPT
  m_title_field   varchar(63),                  -- mobile: dòng tiêu đề của thẻ
  m_sub_fields    varchar(300),                 -- mobile: các cột dòng phụ, cách nhau dấu phẩy
  m_right_field   varchar(63),                  -- mobile: giá trị / trạng thái bên phải
  allow_add       boolean NOT NULL DEFAULT true,
  allow_edit      boolean NOT NULL DEFAULT true,
  allow_delete    boolean NOT NULL DEFAULT true,
  soft_delete     boolean NOT NULL DEFAULT true,
  note            text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      bigint
);

CREATE TABLE sys_searchfld (
  id             bigserial PRIMARY KEY,
  search_code    varchar(20) NOT NULL REFERENCES sys_search(code) ON DELETE CASCADE,
  field_name     varchar(63) NOT NULL,          -- tên cột trong kết quả SQL / bảng gốc
  label          varchar(200) NOT NULL,
  data_type      varchar(10) NOT NULL,          -- TEXT|INT|DECIMAL|DATE|DATETIME|BOOL
  ctrl_type      varchar(12) NOT NULL DEFAULT 'TEXT', -- TEXT|TEXTAREA|NUMBER|DATE|SELECT|LOOKUP|CHECKBOX|FILE
  seq            int NOT NULL DEFAULT 0,
  group_name     varchar(100),                  -- nhóm trong form (Thông tin chung, Liên hệ…)
  col_span       int NOT NULL DEFAULT 12,       -- độ rộng trong form, lưới 24 cột
  -- Lưới
  list_show      boolean NOT NULL DEFAULT true,
  list_width     int,
  list_sortable  boolean NOT NULL DEFAULT true,
  -- Lọc
  filter_show    boolean NOT NULL DEFAULT false,
  filter_op      varchar(8)  DEFAULT 'EQ',      -- EQ|LIKE|RANGE|IN
  -- Form
  form_show      boolean NOT NULL DEFAULT true,
  form_required  boolean NOT NULL DEFAULT false,
  form_readonly  boolean NOT NULL DEFAULT false, -- hiện nhưng không sửa
  db_column      varchar(63),                   -- cột ghi vào base_table (NULL = không ghi, vd cột JOIN)
  default_value  varchar(200),                  -- hằng số hoặc @TODAY, @ME, @MY_DEPT; @CODE:PB:2 = bỏ trống thì tự sinh PB01, PB02…
  options_json   jsonb,                         -- cho SELECT: [{"v":"ACTIVE","t":"Đang làm"}]
  lookup_search  varchar(20),                   -- cho LOOKUP: mã SEARCH nguồn
  lookup_value   varchar(63),                   -- cột giá trị trong SEARCH nguồn
  lookup_text    varchar(63),                   -- cột hiển thị trong SEARCH nguồn
  validate_regex varchar(200),
  is_sensitive   boolean NOT NULL DEFAULT false, -- cần quyền 1205
  UNIQUE (search_code, field_name)
);
```

### 6.3 Ví dụ khai báo màn 1201 – Hồ sơ nhân sự

```sql
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order,
                        scope_emp_field, scope_dept_field)
VALUES ('1201', '1201', 'Hồ sơ nhân sự', $$
SELECT e.id, e.emp_code, e.full_name, e.gender, e.dob, e.phone, e.email,
       e.dept_id, d.name AS dept_name, e.position_id, p.name AS position_name,
       e.manager_id, e.emp_type, e.join_date, e.status,
       e.id_number, e.bank_account, e.base_salary
FROM hr_employee e
LEFT JOIN hr_department d ON d.id = e.dept_id
LEFT JOIN hr_position  p ON p.id = e.position_id
WHERE e.deleted_at IS NULL
$$, 'hr_employee', 'emp_code', 'id', 'dept_id');
```

| field_name | label | ctrl_type | list | filter (op) | form | db_column | ghi chú |
|---|---|---|---|---|---|---|---|
| emp_code | Mã NV | TEXT | ✔ | ✔ LIKE | ✔ bắt buộc | emp_code | regex `^NV\d{4}$` |
| full_name | Họ tên | TEXT | ✔ | ✔ LIKE | ✔ bắt buộc | full_name | |
| gender | Giới tính | SELECT | | | ✔ | gender | options Nam/Nữ |
| dob | Ngày sinh | DATE | | | ✔ | dob | |
| phone | Điện thoại | TEXT | ✔ | ✔ LIKE | ✔ | phone | |
| dept_id | Phòng ban | LOOKUP | | ✔ EQ | ✔ bắt buộc | dept_id | lookup `1203` (id → name) |
| dept_name | Phòng ban | TEXT | ✔ | | | — | cột JOIN, chỉ hiển thị |
| position_id | Chức vụ | LOOKUP | | | ✔ | position_id | lookup `1204` |
| position_name | Chức vụ | TEXT | ✔ | | | — | |
| emp_type | Loại NV | SELECT | ✔ | ✔ IN | ✔ | emp_type | Chính thức / Thời vụ / Công nhật / Bốc xếp |
| join_date | Ngày vào | DATE | ✔ | ✔ RANGE | ✔ | join_date | |
| status | Trạng thái | SELECT | ✔ | ✔ EQ | ✔ | status | Đang làm / Nghỉ việc |
| id_number | Số CCCD | TEXT | | | ✔ | id_number | **is_sensitive** |
| bank_account | Số tài khoản | TEXT | | | ✔ | bank_account | **is_sensitive** |
| base_salary | Lương cơ bản | NUMBER | | | ✔ | base_salary | **is_sensitive** |

### 6.4 Cách backend thực thi

**Đọc (lưới):**

```sql
SELECT q.*, count(*) OVER() AS __total
FROM ( <sql_text> ) q
WHERE 1=1
  AND q.emp_code ILIKE $1                 -- từ filter LIKE
  AND q.join_date BETWEEN $2 AND $3       -- từ filter RANGE
  AND q.dept_id = ANY($4)                 -- phạm vi DEPT: danh sách phòng ban của người dùng
ORDER BY q.join_date DESC                 -- chỉ cho phép cột đã khai báo list_sortable
LIMIT $5 OFFSET $6;
```

**Ghi (thêm/sửa/xóa):** sinh câu lệnh từ `base_table` + các trường có `db_column`:

```sql
INSERT INTO hr_employee (emp_code, full_name, dept_id, ...) VALUES ($1, $2, $3, ...) RETURNING id;
UPDATE hr_employee SET full_name = $1, dept_id = $2, updated_at = now(), updated_by = $3 WHERE id = $4;
UPDATE hr_employee SET deleted_at = now(), deleted_by = $1 WHERE id = $2;   -- xóa mềm
```

### 6.5 Quy tắc an toàn (bắt buộc)

1. `sql_text` **chỉ chứa 1 câu `SELECT` hoặc `WITH … SELECT`**, không có `;`, không comment, không `$$`, không từ khóa ghi/nguy hiểm (`insert, update, delete, drop, alter, create, into, set, lock, pg_sleep, dblink…`). Kiểm tra bằng bộ lọc từ khóa sau khi bỏ chuỗi literal (**không dùng `pg_query_go`** vì cần CGO); khi lưu còn chạy thử `SELECT … LIMIT 0` bằng user chỉ đọc. Lớp chặn chính vẫn là mục 2.
2. Câu đọc chạy trong **transaction READ ONLY** với **user DB chỉ có quyền SELECT** (`hrm_ro`), timeout 5 giây.
3. Mọi giá trị lọc **đi qua tham số** (`$1`, `$2`…), không bao giờ nối chuỗi.
4. Tên cột dùng trong WHERE / ORDER BY / INSERT / UPDATE **phải nằm trong SEARCHFLD** và được kiểm tra lại với `information_schema`; tên được quote bằng `pgx.Identifier`.
5. Chỉ vai trò có quyền **1004 (E)** được sửa khai báo; mọi lần sửa ghi `sys_audit_log` kèm nội dung cũ/mới.
6. Trường `is_sensitive` bị **xóa khỏi kết quả** ở backend nếu người dùng không có quyền 1205.
7. Khai báo được cache trong bộ nhớ, xóa cache khi lưu ở màn 1004.

### 6.6 Điểm mở rộng (hook)

Khi một màn cần thêm logic (kiểm tra trùng mã, tự sinh số…) mà vẫn muốn dùng Meta CRUD, đăng ký hook trong Go theo mã SEARCH:

```go
meta.RegisterHook("1201", meta.Hook{
    BeforeSave: func(ctx context.Context, tx pgx.Tx, row meta.Row, isNew bool) error {
        if isNew && row.String("emp_code") == "" {
            row.Set("emp_code", nextCode(ctx, tx, "NV", 4)) // NV0001
        }
        return nil
    },
})
```

### 6.7 Màn 1004 – Khai báo

- Trái: danh sách SEARCH. Phải: tab **SQL** (editor có tô màu) và tab **Trường** (lưới sửa nhanh SEARCHFLD, kéo thả thứ tự).
- Nút **"Lấy cột từ SQL"**: chạy SQL với `LIMIT 0`, đọc tên + kiểu cột → tự tạo dòng SEARCHFLD.
- Nút **"Xem trước"**: dựng `<CrudView>` ngay trong màn với dữ liệu thật (chế độ chỉ đọc).

---

## 7. Nghiệp vụ từng phân hệ

### 7.1 Lịch làm việc (1301) & Xếp ca (1304)

- Lịch theo **tháng / tuần** cho 1 người (mặc định là chính mình; quản lý chọn người trong phạm vi).
- Mỗi ô ngày hiển thị:
  - **Ca** (vd "HC 08:00–17:00", "Ca đêm"); ngày nghỉ hiện "Nghỉ".
  - **Số việc** được giao trong ngày, có chấm màu nếu có việc quá hạn.
  - **Trạng thái chấm công**: có mặt / nửa công / vắng / phép / chưa điểm danh.
- Bấm vào ngày → panel bên phải: ca, giờ vào–ra thực tế, danh sách việc (bấm đổi trạng thái ngay).
- **Xếp ca 1304**: lưới người × ngày trong tuần, chọn ô hàng loạt → gán ca; "Sao chép tuần trước".

**Việc hiện vào ngày nào:** mọi ngày trong khoảng `start_date` → `due_date` của việc mà người đó được giao và chưa hoàn thành; việc đã xong hiện ở ngày hoàn thành.

### 7.2 Giao việc (1302) & Việc của tôi (1303)

| Trường | Ghi chú |
|---|---|
| Số việc | Tự sinh `CV-2612-0001` |
| Tiêu đề, mô tả | |
| Người nhận | 1 hoặc nhiều người; mỗi người có trạng thái riêng |
| Ngày bắt đầu, hạn | |
| Ưu tiên | Thấp / Bình thường / Cao / Khẩn |
| Trạng thái | Mới → Đang làm → Hoàn thành (hoặc Hủy) |
| Đính kèm, bình luận | |

- Hai kiểu xem: **danh sách** (lọc theo người, trạng thái, hạn) và **Kanban** (kéo thả đổi trạng thái).
- Việc có nhiều người nhận: hoàn thành khi **tất cả** người nhận hoàn thành (hoặc người giao bấm đóng).
- Quá hạn: `due_date < hôm nay` và chưa xong → tô đỏ, hiện trên lịch.
- **1303** là bản gọn cho điện thoại: việc hôm nay, việc quá hạn, nút "Bắt đầu" / "Xong".

### 7.3 Hồ sơ nhân sự (12xx)

- Toàn bộ dùng **Meta CRUD**.
- **Import Excel** cho lần đầu: file mẫu có sẵn cột, kiểm tra trùng mã NV, báo lỗi theo dòng trước khi ghi.
- Loại nhân viên `emp_type`: `OFFICIAL` (chính thức), `SEASONAL` (thời vụ), `DAILY` (công nhật), `LOADER` (bốc xếp). Loại này quyết định cách tính lương (tháng / ngày).
- Giấy tờ (1206) có ngày hết hạn → cảnh báo trước 30 ngày ở trang chủ.

### 7.4 Chấm công (11xx)

**Luồng tổng:**

```mermaid
flowchart TD
  A[Trong ngày] --> B{Ai điểm danh?}
  B -->|Tổ trưởng| C[1101: điểm danh hàng loạt cho tổ]
  B -->|Nhân viên| D[1101: tự khai báo trên điện thoại]
  C --> E[(att_record)]
  D --> E
  F[Sau ngày làm / quên / sai] --> G[1102: khai báo chấm công bù]
  G --> H{1103: người duyệt}
  H -->|Duyệt| E
  H -->|Từ chối| I[Báo lại người khai, kèm lý do]
  E --> J[1104: Bảng công tháng]
  J --> K[1106: Khóa kỳ công]
  K --> L[1603: Lương nháp]
```

**1101 – Điểm danh hằng ngày**

- Tổ trưởng chọn ngày + phòng ban → danh sách nhân viên theo lịch ca → mỗi người chọn **Có mặt / Nửa công / Vắng / Phép**, giờ vào–ra (mặc định theo ca), giờ OT.
- Nút **"Tất cả có mặt"** rồi sửa ngoại lệ → nhanh cho tổ đông người.
- Nhân viên tự khai: nút **"Vào ca" / "Tan ca"** trên điện thoại, ghi giờ máy chủ (không lấy giờ máy điện thoại).
- **Chỉ sửa trực tiếp được trong ngày** (đến 23:59). Qua ngày thì phải làm **chấm công bù**.

**1102 – Khai báo chấm công bù**

- Người khai: chính nhân viên hoặc tổ trưởng khai thay.
- Nội dung: ngày, giờ vào–ra hoặc số công, giờ OT, **lý do (bắt buộc)**, ảnh minh chứng (không bắt buộc).
- Không khai được cho kỳ đã khóa; không khai trùng ngày đang có đơn chờ duyệt.

**1103 – Duyệt chấm công bù**

- Người duyệt = quản lý trực tiếp; danh sách chờ duyệt có số lượng trên menu.
- Duyệt → ghi đè `att_record` của ngày đó, `source = ADJUST`, lưu người duyệt. Từ chối → bắt buộc ghi lý do.
- **Người khai không được tự duyệt đơn của mình.**

**1104 – Bảng công tháng:** lưới người × ngày (ký hiệu `X` = 1 công, `/` = nửa công, `V` = vắng, `P` = phép), cột tổng công, tổng OT; xuất Excel.

**1106 – Khóa kỳ công:** khóa theo tháng; sau khi khóa không điểm danh / bù / sửa được. Mở khóa cần quyền 1106 (P) và ghi nhật ký.

### 7.5 Bốc xếp theo chuyến (14xx)

**Chuyến hàng (1401):**

| Trường | Ghi chú |
|---|---|
| Số chuyến | Tự sinh `BX-2612-0001` |
| Ngày, chiều | Nhập (xuống hàng) / Xuất (bốc lên) |
| Biển số xe, lái xe | Lấy tự động nếu tạo từ phiếu cân (1502) |
| Loại hàng | Danh mục |
| Khối lượng + đơn vị | tấn / kiện / chuyến |
| Đơn giá | Lấy theo bảng 1402 đúng loại hàng + chiều + đơn vị + ngày; **được sửa tay nếu có quyền E, có ghi lý do** |
| Thành tiền | = khối lượng × đơn giá |
| Đội bốc xếp | Chọn nhiều người (lọc nhân viên `emp_type = LOADER` trước) |
| Cách chia | Chia đều (mặc định) / theo tỷ lệ |
| Số phiếu kho, phiếu cân | Liên kết sang kho và 15xx |
| Trạng thái | Nháp → Đã xác nhận → Đã trả |

**Chia tiền:**

- Chia đều: `tiền mỗi người = thành tiền / số người`, phần lẻ (làm tròn đến 1.000đ) dồn cho người đầu danh sách.
- Theo tỷ lệ: nhập tỷ lệ mỗi người (vd đội trưởng 1,2; còn lại 1,0) → `tiền = thành tiền × tỷ lệ / tổng tỷ lệ`.

**Chi trả (1404):**

- **Trả ngay**: chọn các dòng chưa trả của 1 người → tạo phiếu chi (tiền mặt), đánh dấu đã trả.
- **Chuyển sang lương**: dòng chưa trả, đã xác nhận, trong kỳ → tự cộng vào cột "Tiền bốc xếp" của lương nháp. Khi bảng lương khóa → đánh dấu đã trả.
- Mỗi dòng `ld_trip_worker` chỉ được trả **một lần** (ràng buộc trong DB).

**Tổng hợp (1403):** theo người × kỳ: số chuyến, tổng khối lượng, tổng tiền, đã trả, còn nợ.

### 7.6 Kiểm kê xe hàng — bóc tách phiếu cân (15xx) ⭐

**Bài toán:** lái xe gửi ảnh phiếu cân / phiếu hàng (chụp điện thoại, có thể nghiêng, mờ, viết tay một phần). Cần lấy ra dữ liệu có cấu trúc để đối chiếu, tính tiền, nối sang chuyến bốc xếp — không gõ tay.

**Trường cần bóc tách:**

| Trường | Kiểu | Kiểm tra |
|---|---|---|
| Mã phiếu cân | text | Không trùng trong hệ thống |
| Ngày giờ cân | datetime | Không ở tương lai, không quá 30 ngày trước |
| Biển số xe | text | Đúng định dạng biển VN, vd `51C-123.45` |
| Tên lái xe | text | |
| Khách hàng / nhà cung cấp | text | Gợi ý khớp danh mục |
| Tên hàng | text | Gợi ý khớp danh mục loại hàng |
| Khối lượng tổng (cân lần 1) | số (kg) | |
| Khối lượng bì (cân lần 2) | số (kg) | |
| Khối lượng hàng | số (kg) | = tổng − bì (sai số ±1 kg) |
| Đơn giá | số | |
| Thành tiền | số | = khối lượng × đơn giá (theo đơn vị cấu hình) |

**Luồng:**

```mermaid
sequenceDiagram
  participant LX as Lái xe / Điều phối
  participant APP as HRM-Ops
  participant W as Worker bóc tách
  participant AI as Vision LLM
  participant ND as Người soát
  LX->>APP: 1501 Tải ảnh (web / chụp điện thoại)
  APP->>APP: Lưu ảnh gốc, xoay EXIF, thu nhỏ, trạng thái QUEUED
  APP-->>W: Đưa vào hàng đợi
  W->>AI: Ảnh + prompt + JSON schema
  AI-->>W: JSON: giá trị + độ tin cậy từng trường
  W->>APP: Kiểm tra quy tắc, đánh dấu trường nghi vấn, trạng thái REVIEW
  ND->>APP: 1502 Xem ảnh bên trái, dữ liệu bên phải
  ND->>APP: Sửa trường vàng/đỏ, bấm Xác nhận
  APP->>APP: Ghi vt_ticket CONFIRMED
  ND->>APP: (tùy chọn) Tạo chuyến bốc xếp từ phiếu
```

**Thiết kế kỹ thuật:**

- Interface trong Go để thay nhà cung cấp mà không sửa nghiệp vụ:

  ```go
  type Extractor interface {
      Extract(ctx context.Context, img []byte, mime string) (*TicketExtract, error)
  }
  type FieldValue struct {
      Value      string  `json:"value"`
      Confidence float64 `json:"confidence"` // 0..1
  }
  ```

- Mặc định dùng **Claude Opus 5.6** (`LLM_MODEL=claude-opus-5-6`, cần tổ chức Anthropic bật lưu dữ liệu 30 ngày) qua Anthropic Go SDK với **structured outputs** (JSON schema cố định, mỗi trường `{value: string|null, confidence}`), `effort: medium`, bật **fallback phía máy chủ khi bị từ chối** (`fallbacks: "default"`). **Không đặt `temperature`** (model mới không nhận tham số này — khác bản 0.1 ghi “nhiệt độ 0”). Xử lý các `stop_reason`: `refusal`, `schema_enforcement_failed`, `max_tokens` → lỗi để worker thử lại / chuyển nhập tay. Prompt yêu cầu trả `null` khi không đọc được thay vì đoán. `EXTRACTOR=none` → không gọi AI, tạo phiếu trống để nhập tay (dùng khi chưa có khóa API / khách chưa đồng ý gửi ảnh ra ngoài).
- Thông tin xác thực: `LLM_API_KEY` (hoặc `ANTHROPIC_API_KEY`); trên máy dev có thể dùng `ant auth login`.
- **Worker**: goroutine pool 2–4 luồng đọc bảng `vt_upload` trạng thái `QUEUED` (`SELECT … FOR UPDATE SKIP LOCKED`), không cần Redis/RabbitMQ. Tối đa 3 lần thử, lỗi thì `FAILED`, vẫn tạo phiếu trống để nhập tay và có nút “Thử lại”. Khi khởi động, bản ghi kẹt ở `EXTRACTING` được đưa về `QUEUED`.
- **Đánh dấu trên màn soát:**
  - 🟢 tin cậy ≥ 0,9 và qua kiểm tra
  - 🟡 tin cậy 0,6–0,9 → nên xem lại
  - 🔴 tin cậy < 0,6, rỗng, hoặc **sai quy tắc** (tổng − bì ≠ hàng, trùng mã cân, biển số sai định dạng) → **bắt buộc** người soát chạm vào trước khi được xác nhận
- **Chống trùng:** ràng buộc `UNIQUE (ticket_no)` cho phiếu đã xác nhận + cảnh báo khi cùng biển số, cùng giờ cân ±10 phút.
- Lưu `raw_json` của AI để đối chiếu và cải thiện prompt sau này.
- Kênh nhận ảnh:
  - Giai đoạn 1: web kéo thả nhiều ảnh; mobile web chụp trực tiếp (`<input type="file" accept="image/*" capture="environment">`).
  - **Zalo OA** — lái xe gửi ảnh vào Official Account, webhook xác thực chữ ký OA, khử trùng SHA-256 và tạo `vt_upload` (`source = ZALO`) để worker hiện tại bóc tách; cấu hình `ZALO_APP_ID` và `ZALO_OA_SECRET_KEY`.

**Ảnh luôn được giữ:** ảnh lưu xong mới gọi AI. AI tắt hoặc lỗi thì ảnh ở trạng thái “Chưa bóc tách” kèm một phiếu trống: nhập tay ở 1502, hoặc bóc tách sau từng ảnh (`POST /vehicle/uploads/{id}/retry`) hay tất cả (`POST /vehicle/uploads/extract`) khi AI bật. Kết quả AI điền vào đúng phiếu trống đó; phiếu đã có người nhập thì AI không ghi đè. Gửi hỏng vì mất mạng thì ảnh giữ trên máy (tới khi đóng app) để bấm gửi lại.

**Lưu ý:** ảnh phiếu được gửi ra dịch vụ AI bên ngoài → cần khách đồng ý. Phương án dự phòng: chạy OCR nội bộ (PaddleOCR) + luật bóc tách theo mẫu phiếu, độ chính xác thấp hơn với ảnh xấu.

**Báo cáo (1504):** theo ngày / khách / loại hàng: số xe, tổng tấn, tổng tiền; danh sách phiếu chưa nối chuyến bốc xếp.

### 7.7 Lương nháp (16xx)

**Tham số (1601)** — giá trị chỉnh được, không gắn cứng:

| Mã | Ý nghĩa | Mặc định |
|---|---|---|
| `STD_WORKDAYS` | Ngày công chuẩn / tháng | 26 |
| `STD_HOURS` | Giờ / công | 8 |
| `OT_RATE_NORMAL` | Hệ số OT ngày thường | 1,5 |
| `OT_RATE_WEEKEND` | Hệ số OT ngày nghỉ | 2,0 |
| `INS_EMP_RATE` | Tỷ lệ bảo hiểm người lao động đóng | do kế toán nhập |
| `INS_APPLY_TYPES` | Loại NV phải đóng BH | `OFFICIAL` |
| `ROUND_TO` | Làm tròn tiền | 1.000 |

**Công thức mỗi người trong kỳ:**

```
Lương theo công   = (lương tháng / STD_WORKDAYS) × số công        -- NV hưởng lương tháng
                  = đơn giá ngày × số công                         -- NV công nhật / thời vụ
Đơn giá giờ       = lương tháng / STD_WORKDAYS / STD_HOURS
Tiền OT           = đơn giá giờ × giờ OT × hệ số OT
Phụ cấp           = tổng phụ cấp hiệu lực trong kỳ (1602)
Tiền bốc xếp      = tổng ld_trip_worker đã xác nhận, chưa trả, chọn "chuyển sang lương", trong kỳ
Bảo hiểm          = lương đóng BH × INS_EMP_RATE  (chỉ loại NV trong INS_APPLY_TYPES)
Khấu trừ          = tạm ứng + khoản trừ khác trong kỳ (1602)
THỰC LĨNH (nháp)  = Lương theo công + OT + Phụ cấp + Bốc xếp − Bảo hiểm − Khấu trừ
```

**Luồng 1603:** Chọn kỳ → **Tính** (kỳ công phải khóa, nếu chưa thì cảnh báo) → xem bảng, bấm vào dòng để xem chi tiết từng khoản → **Tính lại** bao nhiêu lần cũng được khi còn `DRAFT` → **Khóa** (quyền P) → xuất Excel cho kế toán → phiếu lương (1604) hiện cho từng nhân viên.

> Không tính thuế TNCN ở giai đoạn 1. Bảng lương ghi rõ "NHÁP – chưa phải số chi trả chính thức".

### 7.8 Kho (17xx)

- **Giai đoạn 1:** menu 1701 mở hệ thống kho hiện có (tab mới). Chuyến hàng và phiếu cân có trường **số phiếu kho** để đối chiếu bằng tay.
- **Kho trong app (đợt 1, migration 00035):** mã nguồn `backend/internal/kho/wms/`, `frontend/src/features/kho/wms/`. Nghiệp vụ theo đặc tả WMS của NFactory (nhánh `fix/wms-layout-stocktake`).
  - Trạng thái phiếu: Nháp → Chờ duyệt → Sẵn sàng → Hoàn tất (không quay lại được). Phiếu nhập, xuất lùi được từng bước trước khi hoàn tất; phiếu chuyển thì không. Gửi duyệt cần quyền sửa; duyệt, hoàn tất, trả về cần thêm quyền duyệt.
  - Tồn chỉ đổi khi hoàn tất. Phiếu xuất và phiếu chuyển đã duyệt thì giữ hàng. Mọi biến động ghi vào sổ `wh_move`; tổng sổ của một lô luôn bằng tồn của lô.
  - Tham số ở 1005: `WH_CAP_VOLUME/WEIGHT/SIZE/STRUCT` (OFF / WARN / BLOCK), `WH_ISSUE_ORDER` (thứ tự xuất), `WH_CODE_SOURCE` (số lô, serial của nhà CC hay tự sinh).
  - Mã quét: tem vị trí `…/f/1711?u=<id>`, tem hàng `Mã hàng: X; Lô/Serial: Y; Số lượng: Z`, GTIN / GS1, mã hàng, số lô, serial. Nhận bằng camera, máy quét cầm tay hoặc gõ tay.
  - Dữ liệu bắt đầu trống; tồn đầu kỳ nhập từ Excel thành phiếu nhập nháp.
  - **Kiểm kê (1715, migration 00039):** phiếu `STK-…` theo kho và ngày; chọn từng kệ hoặc cả kho, đếm theo ô, ô trống phải xác nhận. Quét tem vị trí để mở kệ, quét hàng thì ghi đủ số sổ rồi sửa nếu khác; hàng thấy ngoài sổ thêm được ngay. Số đếm lưu ở máy trước (`localStorage` `wh.count.<id>`) nên mất mạng vẫn đếm, có mạng thì tự gửi.
    - Chênh lệch = số đếm − tồn sổ **tại lúc đếm** (không muộn hơn cuối ngày kiểm kê), tính lại từ `wh_move`. Hàng nhập, xuất sau lúc đếm vì vậy không bị ghi đè khi hoàn tất.
    - Tồn chỉ đổi khi hoàn tất (quyền duyệt), một lần cho cả các phiếu đang chọn; không mở lại được. Bút toán điều chỉnh nằm trong `wh_move` với `count_id`.
  - **Quét nhanh (1716):** một ô quét cho mọi mã. Mã phiếu thì mở phiếu; hàng, lô, serial, vị trí thì hiện tồn và nút mở sơ đồ 3D đúng chỗ.
  - **Tìm trên sơ đồ (1719):** ô tìm nổi trên cả 2D và 3D, theo hàng, lô, serial, vị trí. Chỗ tìm thấy tô cam, camera bay tới và cắm ghim, mũi tên sang chỗ kế tiếp. Tham số địa chỉ: `?q=<mã>`, `?lots=<lô>:<số lượng>,…` (hàng của một phiếu, xếp theo đường đi).
  - Phiếu nhập, chuyển: "Xếp vào kệ, khu" xếp cả nhóm dòng vào nơi đã chọn, theo sức chứa. Phiếu có nút "Sơ đồ" để xem chỗ cần tới lấy.
  - Chưa làm: yêu cầu vật tư, lịch tồn, tổng quan, nhật ký. Không làm RFID, tồn kho công đoạn và phần cần lệnh sản xuất / BOM.
- **Giai đoạn 2:** API đồng bộ phiếu nhập/xuất (nếu hệ thống kho có API) → tự gợi ý ghép chuyến hàng ↔ phiếu kho theo biển số + ngày.

### 7.9 Giao diện web & mobile (PWA)

**Nguyên tắc:** một codebase React, một bộ API, hai bố cục chuyển tự động theo độ rộng màn hình (`useMediaQuery('(max-width:760px)')`). Màn nào chưa có bố cục mobile riêng thì hiển thị bố cục desktop co giãn (không bao giờ tràn ngang).

**Desktop**

- Thanh bên: menu **dạng dropdown theo phân hệ**. Chỉ mở sẵn phân hệ đang dùng; phân hệ đang thu gọn vẫn hiện số việc chờ (badge).
- Ô "Nhập mã" + Ctrl+K luôn ở đầu thanh bên.

**Mobile (chạy như app)**

| Thành phần | Thiết kế |
|---|---|
| Thanh trên | Tiêu đề màn + mã tính năng, nút quay lại khi ở màn con, nút tìm theo mã, avatar |
| Thanh tab dưới | Trang chủ · tối đa 4 màn · **Thêm** (toàn bộ tính năng). Mặc định **Tin nhắn** (2101) · **Công việc** (1303) · **Chấm công** (1101) · **Xe hàng** (1501), đổi ở 1005. Có badge số việc chờ |
| Thao tác chính | Nút nổi (FAB) góc phải: giao việc, thêm bản ghi, khai báo bù… |
| Hành động cuối màn | Thanh cố định phía trên tab: Lưu điểm danh, Xác nhận phiếu, Khóa bảng lương… (ngón cái với tới) |
| Form | Bottom sheet cao 94% màn hình, nút Hủy / Lưu ở đáy |
| Danh sách | Thẻ / dòng có avatar thay cho bảng; bộ lọc thành ô tìm + chip hoặc **dropdown** khi nhiều lựa chọn |
| Tìm theo mã | Toàn màn hình |
| Ô nhập | Cỡ chữ 16px (tránh iOS tự phóng to), vùng chạm ≥ 44px, bàn phím số cho ô số (`inputmode="decimal"`) |
| Tai thỏ / thanh home | Dùng `env(safe-area-inset-*)` |

**Quy ước chung cho popup và ô số**

- Popup nào cũng có nút X. `Modal` / `Drawer` có sẵn; khung trượt trên điện thoại dùng `Sheet`, hoặc `SheetHead` nếu tự dựng `Popup`. Kiểm tra bằng `Sheet.test.ts` và `npx playwright test --project=popup` (bấm thử từng nút trên mọi màn, chỉ chạy trên CSDL thử).
- Ô tiền, kg, số lượng dùng `NumInput`: tự chấm hàng nghìn khi gõ, phần lẻ dùng dấu phẩy. Thêm `money` cho ô tiền, khi đó dấu chấm luôn là hàng nghìn.

**Màn mobile được thiết kế riêng**

| Mã | Trên mobile |
|---|---|
| 1301 | Lịch tháng gọn (chấm công + chấm việc dưới mỗi ngày), bên dưới là ca, chấm công và việc của ngày chọn |
| 1302 | Tab Mới / Đang làm / Hoàn thành; mỗi thẻ có nút "Bắt đầu" / "Hoàn thành" |
| 1101 | Tab **Của tôi**: đồng hồ + nút lớn **Vào ca / Tan ca** (giờ máy chủ), lịch sử 5 ngày, nút khai báo bù. Tab **Điểm danh tổ**: thẻ từng người, 4 nút trạng thái to, thanh "Tất cả có mặt / Lưu" |
| 1103 | Thẻ đơn bù, nút Duyệt / Từ chối to |
| 12xx, 1105, 1402 (Meta CRUD) | Ô tìm + chip lọc + danh sách; bấm dòng mở bottom sheet sửa. Khai thêm 3 cột hiển thị mobile trong `sys_search`: `m_title_field`, `m_sub_fields`, `m_right_field` |
| 1401 | Danh sách chuyến → màn chi tiết: số tiền lớn, đội bốc xếp, nút Xác nhận |
| 1501 | Nút lớn **Chụp phiếu cân** mở camera sau (`capture="environment"`) |
| 1502 | Dropdown chọn phiếu, ảnh gốc thu gọn được, các trường xếp dọc, thanh Xác nhận cố định |
| 1603 | Tổng thực lĩnh + danh sách người; chạm để xem cách tính |
| 1002 | Dropdown chọn vai trò, phân hệ dạng dropdown, 6 nút quyền dạng chip |
| 1004 | Dùng được nhưng khuyến nghị làm trên máy tính |

**PWA:** có `manifest.webmanifest` (tên, icon, màu nền, `display: standalone`) → "Thêm vào màn hình chính" là mở như app, không có thanh địa chỉ. Service worker chỉ cache giao diện (không cache dữ liệu nghiệp vụ). Giai đoạn 2 có thể thêm thông báo đẩy (Web Push) cho đơn chờ duyệt.

#### Chuyển động

Dùng chung ở `app/motion.tsx`, thời lượng ở đầu `global.css` (`--t-*`). Chỉ chạy bằng `transform` / `opacity`; đóng nhanh hơn mở.

| Chỗ | Nhịp |
|---|---|
| Đổi tab ở thanh dưới (điện thoại) | hai màn trượt liền nhau theo thứ tự tab, 380 ms; thanh đầu đứng yên, chỉ đổi chữ; viên nền ở thanh dưới trượt theo |
| Mở màn con / quay lại (điện thoại) | màn trên trượt hết cỡ, màn dưới lùi 30%, 380 ms |
| Đổi màn (máy tính) | màn cũ tan dần trên màn mới, 240 ms |
| Tab con | trượt vào 36px từ phía tab vừa bấm, 340 ms |
| Form trên điện thoại | trượt lên 400 ms, xuống 320 ms |
| Phòng chat trên điện thoại | trượt từ phải 380 ms, ra 340 ms, danh sách lùi 30% |
| Khay "+", thao tác với tin | 200–240 ms, đóng 150–170 ms |
| Tin mới | 200 ms, chỉ với tin gửi hoặc tới sau khi mở phòng |

- **Khung mở theo điều kiện phải bọc `Keep`**: `<Keep>{open && <Form onClose=… />}</Keep>`, không thì đóng là biến mất (`Sheet.test.ts` kiểm tra). Mở lại khi khung cũ còn đang trượt ra thì luôn là khung mới, không dính dữ liệu lần nhập trước.
- Khung trượt dùng `components/Popup.tsx` (`Popup`, `SideDrawer`), không dùng `Popup` của antd-mobile.
- Các chuyển động trượt dùng chung đường cong của iPhone `--e-ios` (`cubic-bezier(.32,.72,0,1)`): đi ngay khi chạm, dừng êm.
- Tab con bọc `<Swap k={tab} i={thứ tự}>`; `i` để biết trượt từ trái hay phải (ngày tháng thì tự biết). Nút nổi `.m-fab` và thanh `.m-bar` bọc `<Dock>` để không trôi theo trang.
- Màn mới khai bằng `screen(() => import(…))` trong `routes.tsx`: app tải trước lúc rảnh, và giữ màn cũ tới khi màn mới sẵn sàng.
- Đổi màn: màn cũ được giữ lại (bản chụp `.ghost`) một nhịp tối đa 0,12 giây chờ dữ liệu lần đầu, rồi hai màn chạy cùng lúc. Không có nhịp trống ở giữa.
- Mở phòng chat: tên, ảnh, ô nhập có ngay từ khung đầu (lấy ở danh sách); tin và thông tin phòng tải trước (`chat/prime.ts`), rời phòng thì cất lại 40 tin cuối.
- Bàn phím điện thoại (`chat/keyboard.ts`): Safari báo cỡ mới muộn, nên khung chat co ngay theo chiều cao bàn phím lần trước rồi chỉnh lại. Ô nhập nhận con trỏ với `preventScroll` để Safari không đẩy trang. Sau phòng luôn có nền trắng `.ch-back`.
- Bảng thao tác với tin (`chat/Menu.tsx`) mở ngay dưới ngón tay đang giữ, nên chỉ nhận cú chạm bắt đầu sau khi bảng mở; cú bấm điện thoại tự phát lúc nhấc tay bị bỏ qua.
- Đổi màn thì về đầu trang; bấm quay lại thì về đúng chỗ đang xem.
- **Bấm quay lại** (nút lùi Android, vuốt mép iPhone, nút lùi trình duyệt) theo một luật chung ở `frontend/src/app/history.ts`:
  - Đang mở form, hộp thoại, khung trượt, ảnh to: đóng khung trên cùng, vẫn ở màn đang làm. Form đang sửa dở mà có hỏi lại thì vẫn hỏi. Khung mới viết phải dùng `Popup`, `Sheet`, `SideDrawer`, `components/Modal`, hoặc tự gọi `useBackClose`.
  - Không mở gì: về màn trước đúng một nấc. Chi tiết nằm trên đường dẫn (`?id=`, `?doc=`…) mở, đóng bằng `useSubs()`, không tự `setSp`: đóng mà thay tại chỗ sẽ để lại nấc trùng, bấm quay lại màn đứng yên.
  - App trên điện thoại mở thẳng vào một màn (từ thông báo) có sẵn Trang chủ phía sau, không văng khỏi app.
- Một màn gặp lỗi thì chỉ màn đó báo lỗi, vẫn quay lại và sang tab khác được.
- Máy bật "Giảm chuyển động" thì tắt hết. Kiểm tra: `npx playwright test --project=motion`.

### 7.10 Bộ nhận diện trắng – xanh dương

- **Logo**: chữ H, thanh ngang là dấu tích. Nguồn: `frontend/public/favicon.svg` và `components/Logo.tsx`; icon PWA gồm `icon-192`, `icon-512`, `icon-maskable-512`, `apple-touch-icon`.
- **Màu chính** `#1457D9` · đậm `#0F45B0` · nền nhạt `#E3EDFE` / `#F1F6FF` · nền trang `#F3F6FB` · chữ `#0F1E3A` · chữ phụ `#53627C` · viền `#DFE6F1`. Khai báo ở `app/global.css` (biến CSS) và `app/theme.ts` (Ant Design), sửa thì sửa cả hai.
- **Chọn giao diện**: Sáng (mặc định), Tối, Tết, hoặc Theo máy (sáng/tối theo cài đặt của máy). Đổi trong menu tài khoản (máy tính) hoặc tab Thêm (điện thoại); nhớ theo từng máy (`app/look.ts`). In ra giấy luôn theo màu sáng; ảnh nền sơ đồ kho giữ sáng.
- **Giao diện Tết**: đỏ, vàng, cành mai ở đầu Trang chủ và màn đăng nhập (`components/Tet.tsx`). Trong 60 ngày trước Tết có dòng đếm ngược, từ mùng 1 đến mùng 10 là lời chúc. Ngày Tết 2027–2032 khai trong `app/tet.ts`, hết thì thêm.
- **Viết màu mới**: dùng biến, không ghi mã màu thẳng. Chữ và biểu tượng dùng `--brand-ink`, nền nút dùng `--brand`; nền đậm của trạng thái dùng `--ok-f`, `--bad-f`… Thêm giao diện mới: thêm một khối biến trong `global.css`, một bộ màu trong `app/theme.ts`, `app/look.ts` và đoạn script đầu `index.html`.
- **Màu trạng thái** (không dùng để trang trí): xanh lá = có mặt / đạt, vàng cam = nửa công / cần chú ý, đỏ = vắng / lỗi, tím = nghỉ phép.
- **Font**: Be Vietnam Pro cho tiêu đề, Inter cho nội dung và số. Font đóng gói cùng ứng dụng, không tải từ Google.
- **Mobile**: thanh đầu màu xanh liền thanh trạng thái. Thanh dưới có Trang chủ, tối đa 4 màn theo quyền và Thêm; 4 màn này đặt ở **1005**, nút **Thanh menu điện thoại** (tham số `MOBILE_TABS`, chọn tối đa 8 mã theo thứ tự ưu tiên, mỗi người thấy 4 màn đầu tiên mình có quyền). Trang chủ có thẻ ca hôm nay, tối đa 8 ô mở nhanh. Mỗi người tự chọn và sắp xếp bằng nút **Tùy chỉnh** (lưu ở `sys_user.home_quick`, `PUT /api/me/quick`); chưa chọn thì theo quyền và thứ tự `QUICK` trong `features/home/Home.tsx`. Đây chỉ là lối tắt, không cấp thêm quyền, rồi số liệu và việc cần làm.

---

## 8. Mô hình dữ liệu

### 8.1 Sơ đồ quan hệ chính

```mermaid
erDiagram
  sys_user ||--o{ sys_user_role : has
  sys_role ||--o{ sys_user_role : has
  sys_role ||--o{ sys_role_feature : grants
  sys_feature ||--o{ sys_role_feature : on
  sys_feature ||--o{ sys_search : declares
  sys_search ||--o{ sys_searchfld : fields
  sys_user }o--|| hr_employee : "is"

  hr_department ||--o{ hr_employee : contains
  hr_position ||--o{ hr_employee : holds
  hr_employee ||--o{ hr_contract : has
  hr_employee ||--o{ hr_document : has

  wk_shift ||--o{ wk_schedule : used
  hr_employee ||--o{ wk_schedule : works
  wk_task ||--o{ wk_task_assignee : assigned
  hr_employee ||--o{ wk_task_assignee : receives

  hr_employee ||--o{ att_record : daily
  hr_employee ||--o{ att_adjust_request : requests

  ld_rate ||--o{ ld_trip : prices
  ld_trip ||--o{ ld_trip_worker : split
  hr_employee ||--o{ ld_trip_worker : earns
  vt_ticket |o--o| ld_trip : creates

  vt_upload ||--o| vt_ticket : extracted
  py_payroll ||--o{ py_payroll_line : lines
  hr_employee ||--o{ py_payroll_line : paid
```

### 8.2 Quy ước chung

- Khóa chính `id bigserial`; mã nghiệp vụ (`emp_code`, `trip_no`…) là cột riêng có `UNIQUE`.
- Mọi bảng nghiệp vụ có: `created_at, created_by, updated_at, updated_by, deleted_at, deleted_by`.
- Tiền: `numeric(15,0)` (VNĐ không có số lẻ). Khối lượng: `numeric(12,3)`. Công: `numeric(4,2)`.
- Thời gian: `timestamptz`; ngày làm việc: `date`.
- Trạng thái: `varchar` + `CHECK`, không dùng enum của PostgreSQL (dễ thêm giá trị).

### 8.3 DDL các bảng nghiệp vụ

```sql
-- ===== Hệ thống =====
CREATE TABLE sys_feature (
  code varchar(4) PRIMARY KEY CHECK (code ~ '^\d{4}$'),
  module_code varchar(2) NOT NULL,
  name varchar(200) NOT NULL,
  route varchar(200),                 -- '/f/1101'
  screen_type varchar(10) NOT NULL DEFAULT 'CUSTOM', -- CUSTOM|META|LINK|PERM
  sort int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE sys_role (id bigserial PRIMARY KEY, code varchar(30) UNIQUE NOT NULL, name varchar(200) NOT NULL);
CREATE TABLE sys_role_feature (
  role_id bigint REFERENCES sys_role(id) ON DELETE CASCADE,
  feature_code varchar(4) REFERENCES sys_feature(code),
  can_view boolean NOT NULL DEFAULT false, can_add boolean NOT NULL DEFAULT false,
  can_edit boolean NOT NULL DEFAULT false, can_delete boolean NOT NULL DEFAULT false,
  can_approve boolean NOT NULL DEFAULT false, can_export boolean NOT NULL DEFAULT false,
  data_scope varchar(4) NOT NULL DEFAULT 'SELF' CHECK (data_scope IN ('SELF','DEPT','ALL')),
  PRIMARY KEY (role_id, feature_code)
);
CREATE TABLE sys_user (
  id bigserial PRIMARY KEY, username varchar(50) UNIQUE NOT NULL, password_hash text NOT NULL,
  employee_id bigint, is_active boolean NOT NULL DEFAULT true, last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sys_user_role (user_id bigint REFERENCES sys_user(id) ON DELETE CASCADE,
  role_id bigint REFERENCES sys_role(id) ON DELETE CASCADE, PRIMARY KEY (user_id, role_id));
CREATE TABLE sys_file (id bigserial PRIMARY KEY, path text NOT NULL, mime varchar(100), size_bytes bigint,
  sha256 char(64), uploaded_by bigint, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sys_param (code varchar(50) PRIMARY KEY, name varchar(200), value text, note text);
CREATE TABLE sys_audit_log (id bigserial PRIMARY KEY, user_id bigint, feature_code varchar(4),
  action varchar(20), entity varchar(63), entity_id bigint, old_data jsonb, new_data jsonb,
  ip inet, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sys_seq (prefix varchar(20) PRIMARY KEY, last_no int NOT NULL DEFAULT 0); -- sinh số chứng từ

-- ===== Nhân sự =====
CREATE TABLE hr_department (id bigserial PRIMARY KEY, code varchar(20) UNIQUE NOT NULL, name varchar(200) NOT NULL,
  parent_id bigint REFERENCES hr_department(id), manager_id bigint, deleted_at timestamptz);
CREATE TABLE hr_position (id bigserial PRIMARY KEY, code varchar(20) UNIQUE NOT NULL, name varchar(200) NOT NULL,
  deleted_at timestamptz);
CREATE TABLE hr_employee (
  id bigserial PRIMARY KEY,
  emp_code varchar(20) UNIQUE NOT NULL, full_name varchar(200) NOT NULL,
  gender varchar(1), dob date, phone varchar(20), email varchar(200), address text,
  id_number varchar(20), id_issue_date date, id_issue_place varchar(200),
  dept_id bigint REFERENCES hr_department(id), position_id bigint REFERENCES hr_position(id),
  manager_id bigint REFERENCES hr_employee(id),
  emp_type varchar(10) NOT NULL DEFAULT 'OFFICIAL' CHECK (emp_type IN ('OFFICIAL','SEASONAL','DAILY','LOADER')),
  salary_type varchar(5) NOT NULL DEFAULT 'MONTH' CHECK (salary_type IN ('MONTH','DAY')),
  base_salary numeric(15,0) NOT NULL DEFAULT 0,     -- lương tháng hoặc đơn giá ngày
  insurance_salary numeric(15,0) NOT NULL DEFAULT 0,
  bank_account varchar(30), bank_name varchar(200),
  join_date date, leave_date date,
  status varchar(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','LEFT')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint,
  updated_at timestamptz, updated_by bigint, deleted_at timestamptz, deleted_by bigint
);
CREATE TABLE hr_contract (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  contract_no varchar(50) NOT NULL, contract_type varchar(20), start_date date NOT NULL, end_date date,
  salary numeric(15,0), file_id bigint REFERENCES sys_file(id), deleted_at timestamptz);
CREATE TABLE hr_document (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  doc_type varchar(30) NOT NULL, file_id bigint REFERENCES sys_file(id), expiry_date date, deleted_at timestamptz);

-- ===== Lịch & công việc =====
CREATE TABLE wk_shift (id bigserial PRIMARY KEY, code varchar(10) UNIQUE NOT NULL, name varchar(100) NOT NULL,
  start_time time NOT NULL, end_time time NOT NULL, break_minutes int NOT NULL DEFAULT 60,
  work_value numeric(4,2) NOT NULL DEFAULT 1, is_night boolean NOT NULL DEFAULT false, deleted_at timestamptz);
CREATE TABLE wk_schedule (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  work_date date NOT NULL, shift_id bigint REFERENCES wk_shift(id),   -- NULL = ngày nghỉ
  note varchar(200), UNIQUE (employee_id, work_date));
CREATE TABLE wk_task (
  id bigserial PRIMARY KEY, task_no varchar(20) UNIQUE NOT NULL,
  title varchar(300) NOT NULL, description text,
  priority smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),   -- 1 thấp … 4 khẩn
  status varchar(10) NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','DOING','DONE','CANCEL')),
  start_date date NOT NULL, due_date date NOT NULL, completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, deleted_at timestamptz
);
CREATE TABLE wk_task_assignee (task_id bigint REFERENCES wk_task(id) ON DELETE CASCADE,
  employee_id bigint REFERENCES hr_employee(id),
  status varchar(10) NOT NULL DEFAULT 'NEW', done_at timestamptz, PRIMARY KEY (task_id, employee_id));
CREATE TABLE wk_task_comment (id bigserial PRIMARY KEY, task_id bigint REFERENCES wk_task(id) ON DELETE CASCADE,
  user_id bigint, content text NOT NULL, file_id bigint, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON wk_task_assignee (employee_id);
CREATE INDEX ON wk_task (start_date, due_date);

-- ===== Chấm công =====
CREATE TABLE att_period (period char(7) PRIMARY KEY,            -- '2026-12'
  status varchar(6) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','LOCKED')),
  locked_by bigint, locked_at timestamptz);
CREATE TABLE att_record (
  id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id), work_date date NOT NULL,
  status varchar(8) NOT NULL CHECK (status IN ('PRESENT','HALF','ABSENT','LEAVE')),
  check_in timestamptz, check_out timestamptz,
  work_value numeric(4,2) NOT NULL DEFAULT 0, ot_hours numeric(5,2) NOT NULL DEFAULT 0,
  source varchar(8) NOT NULL CHECK (source IN ('SELF','MANAGER','ADJUST','IMPORT')),
  adjust_id bigint, note varchar(300),
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  UNIQUE (employee_id, work_date)
);
CREATE TABLE att_adjust_request (
  id bigserial PRIMARY KEY, req_no varchar(20) UNIQUE NOT NULL,
  employee_id bigint NOT NULL REFERENCES hr_employee(id), work_date date NOT NULL,
  status_req varchar(8) NOT NULL CHECK (status_req IN ('PRESENT','HALF','ABSENT','LEAVE')),
  check_in time, check_out time, work_value numeric(4,2) NOT NULL, ot_hours numeric(5,2) NOT NULL DEFAULT 0,
  reason text NOT NULL, file_id bigint,
  status varchar(8) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  approver_id bigint, decided_at timestamptz, reject_reason text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint NOT NULL,
  CHECK (approver_id IS NULL OR approver_id <> created_by)
);
CREATE UNIQUE INDEX ON att_adjust_request (employee_id, work_date) WHERE status = 'PENDING';

-- ===== Bốc xếp =====
CREATE TABLE ld_cargo_type (id bigserial PRIMARY KEY, code varchar(20) UNIQUE NOT NULL, name varchar(200) NOT NULL);
CREATE TABLE ld_rate (
  id bigserial PRIMARY KEY, cargo_type_id bigint NOT NULL REFERENCES ld_cargo_type(id),
  direction varchar(3) NOT NULL CHECK (direction IN ('IN','OUT')),
  unit varchar(8) NOT NULL CHECK (unit IN ('TON','PACKAGE','TRIP')),
  unit_price numeric(15,0) NOT NULL, effective_from date NOT NULL, effective_to date, deleted_at timestamptz
);
CREATE TABLE ld_trip (
  id bigserial PRIMARY KEY, trip_no varchar(20) UNIQUE NOT NULL, trip_date date NOT NULL,
  direction varchar(3) NOT NULL CHECK (direction IN ('IN','OUT')),
  vehicle_plate varchar(20), driver_name varchar(200), cargo_type_id bigint REFERENCES ld_cargo_type(id),
  quantity numeric(12,3) NOT NULL, unit varchar(8) NOT NULL, rate_id bigint REFERENCES ld_rate(id),
  unit_price numeric(15,0) NOT NULL, price_override_reason varchar(300),
  amount numeric(15,0) NOT NULL,
  split_method varchar(5) NOT NULL DEFAULT 'EQUAL' CHECK (split_method IN ('EQUAL','RATIO')),
  pay_method varchar(7) NOT NULL DEFAULT 'PAYROLL' CHECK (pay_method IN ('CASH','PAYROLL')),
  vt_ticket_id bigint, wms_doc_no varchar(50),
  status varchar(9) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','CONFIRMED','PAID','CANCEL')),
  note text, created_at timestamptz NOT NULL DEFAULT now(), created_by bigint,
  confirmed_by bigint, confirmed_at timestamptz, deleted_at timestamptz
);
CREATE TABLE ld_trip_worker (
  id bigserial PRIMARY KEY, trip_id bigint NOT NULL REFERENCES ld_trip(id) ON DELETE CASCADE,
  employee_id bigint NOT NULL REFERENCES hr_employee(id), ratio numeric(5,2) NOT NULL DEFAULT 1,
  amount numeric(15,0) NOT NULL,
  paid_status varchar(6) NOT NULL DEFAULT 'UNPAID' CHECK (paid_status IN ('UNPAID','PAID')),
  payment_id bigint, payroll_line_id bigint,
  UNIQUE (trip_id, employee_id),
  CHECK (NOT (payment_id IS NOT NULL AND payroll_line_id IS NOT NULL))   -- chỉ trả một lần
);
CREATE TABLE ld_payment (id bigserial PRIMARY KEY, pay_no varchar(20) UNIQUE NOT NULL,
  employee_id bigint NOT NULL REFERENCES hr_employee(id), total numeric(15,0) NOT NULL,
  paid_at timestamptz NOT NULL DEFAULT now(), paid_by bigint, note text);

-- ===== Kiểm kê xe hàng =====
CREATE TABLE vt_upload (
  id bigserial PRIMARY KEY, file_id bigint NOT NULL REFERENCES sys_file(id),
  source varchar(6) NOT NULL DEFAULT 'WEB' CHECK (source IN ('WEB','MOBILE','ZALO')),
  status varchar(10) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','EXTRACTING','REVIEW','DONE','FAILED')),
  attempts int NOT NULL DEFAULT 0, model varchar(100), raw_json jsonb, error text,
  uploaded_by bigint, created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
CREATE INDEX ON vt_upload (status) WHERE status IN ('QUEUED','EXTRACTING');
CREATE TABLE vt_ticket (
  id bigserial PRIMARY KEY, upload_id bigint REFERENCES vt_upload(id),
  ticket_no varchar(50), weigh_time timestamptz, vehicle_plate varchar(20), driver_name varchar(200),
  customer varchar(300), goods_name varchar(300),
  gross_kg numeric(12,3), tare_kg numeric(12,3), net_kg numeric(12,3),
  unit_price numeric(15,0), price_unit varchar(4) DEFAULT 'TON' CHECK (price_unit IN ('KG','TON')),
  amount numeric(15,0),
  confidence jsonb,                    -- {"ticket_no":0.97,"vehicle_plate":0.72,...}
  issues jsonb,                        -- [{"field":"net_kg","rule":"GROSS_MINUS_TARE"}]
  status varchar(9) NOT NULL DEFAULT 'REVIEW' CHECK (status IN ('REVIEW','CONFIRMED','REJECTED')),
  confirmed_by bigint, confirmed_at timestamptz, ld_trip_id bigint REFERENCES ld_trip(id),
  wms_doc_no varchar(50), note text, deleted_at timestamptz
);
CREATE UNIQUE INDEX vt_ticket_no_uq ON vt_ticket (ticket_no) WHERE status = 'CONFIRMED' AND deleted_at IS NULL;
CREATE INDEX ON vt_ticket (vehicle_plate, weigh_time);

-- ===== Lương =====
CREATE TABLE py_allowance (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  type varchar(30) NOT NULL, amount numeric(15,0) NOT NULL, from_period char(7) NOT NULL, to_period char(7),
  deleted_at timestamptz);
CREATE TABLE py_deduction (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  period char(7) NOT NULL, type varchar(10) NOT NULL CHECK (type IN ('ADVANCE','OTHER')),
  amount numeric(15,0) NOT NULL, note text, deleted_at timestamptz);
CREATE TABLE py_payroll (id bigserial PRIMARY KEY, period char(7) UNIQUE NOT NULL,
  status varchar(6) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','LOCKED')),
  calculated_at timestamptz, calculated_by bigint, locked_at timestamptz, locked_by bigint);
CREATE TABLE py_payroll_line (
  id bigserial PRIMARY KEY, payroll_id bigint NOT NULL REFERENCES py_payroll(id) ON DELETE CASCADE,
  employee_id bigint NOT NULL REFERENCES hr_employee(id),
  salary_type varchar(5), base_salary numeric(15,0), std_days numeric(4,1),
  work_days numeric(5,2), ot_hours numeric(6,2),
  salary_by_work numeric(15,0), ot_amount numeric(15,0), allowance numeric(15,0),
  loading_amount numeric(15,0), insurance numeric(15,0), deduction numeric(15,0), net_amount numeric(15,0),
  detail jsonb,                         -- chi tiết từng khoản để hiện khi bấm vào dòng
  UNIQUE (payroll_id, employee_id)
);
```

---

## 9. Migration

### 9.1 Migration cấu trúc (goose, chạy tự động khi khởi động)

| File | Nội dung |
|---|---|
| `00001_sys_core.sql` | sys_feature, sys_role, sys_role_feature, sys_user, sys_user_role, sys_file, sys_param, sys_audit_log, sys_seq |
| `00002_meta_crud.sql` | sys_search, sys_searchfld |
| `00003_hr.sql` | hr_department, hr_position, hr_employee, hr_contract, hr_document |
| `00004_schedule_task.sql` | wk_shift, wk_schedule, wk_task, wk_task_assignee, wk_task_comment |
| `00005_attendance.sql` | att_period, att_record, att_adjust_request |
| `00006_loading.sql` | ld_cargo_type, ld_rate, ld_trip, ld_trip_worker, ld_payment |
| `00007_vehicle_ticket.sql` | vt_upload, vt_ticket |
| `00008_payroll.sql` | py_allowance, py_deduction, py_payroll, py_payroll_line |
| `00009_db_roles.sql` | Tạo user DB `hrm_ro` (chỉ SELECT) cho Meta CRUD đọc |
| `00010_seed_features.sql` | Toàn bộ mã tính năng mục 4 |
| `00011_seed_roles.sql` | 6 vai trò mặc định + ma trận quyền mục 5.2 + tài khoản `admin` (đổi mật khẩu lần đầu) |
| `00012_seed_search_meta.sql` | Khai báo SEARCH/SEARCHFLD cho mọi màn Meta CRUD (1001, 1003, 1005, 1006, 1105, 1201–1206, 1402, 1503, 1601, 1602) |
| `00013_seed_params.sql` | Tham số lương, ca mặc định (HC, ca đêm), loại hàng mẫu |
| `00014_unaccent.sql` | Hàm `f_unaccent()` (tìm không dấu) |
| `00015_suggest_gps_leave_ack.sql` | `sys_searchfld.suggest`; `att_site`; cột GPS ở `att_record`; `py_payslip_ack`; `wk_task_check`; tham số `ATT_GEO_MODE`, `LEAVE_DAYS_PER_YEAR`, `LEAVE_SENIORITY_YEARS`, `HR_ALERT_DAYS`; tính năng 1107 |
| `00016_text_templates.sql` | `sys_suggest_key`, `sys_text_template` (+ mẫu mặc định), view `v_suggest_key`; tính năng 1007 + SEARCH `1007`, `SGKEY` |
| `00017_suggest_payslip_reply.sql` | Khóa gợi ý `payslip.reply` + mẫu trả lời phản hồi phiếu lương |
| `00018_vt_partner_lo_settlement.sql` | `vt_partner`, `vt_settlement`, cột trừ lồ ở `vt_ticket`; tính năng 1505–1507, vai trò DRIVER |
| `00019_module_toggle.sql` | `sys_module_group`; `sys_module.group_code, is_enabled, requires`; `sys_feature.shared_with`; view `v_module_on`, `v_feature_on`; tính năng 1008 |
| `00026_seasonal_workers.sql` | `tv_worker`, `tv_day`, `tv_payment`, view `v_tv_day`; tính năng 1108, 1605 |
| `00027_sales_receivables.sql` | `sl_account`, `sl_order`, `sl_order_line`, `sl_receipt`, view `v_sl_entry`; phân hệ 20, tính năng 2001, 2002 |
| `00028_auto_codes.sql` | Mã danh mục tự sinh khi bỏ trống (`@CODE:`) |
| `00029_employee_accounts.sql` | Cột Tài khoản ở màn 1201 |
| `00038_retail.sql` | Bán hàng nhiều ngành: `sl_shop`, `sl_table`, `sl_product`, `sl_sku`, `sl_unit`, `sl_option`, `sl_part`, `sl_price_list`, `sl_price`, `sl_promo`, `sl_shift`, `sl_sale(_line)`, `sl_delivery(_line)`, `sl_return(_line)`, `sl_pay`, `sl_point`; `sl_account.credit_limit`, `price_list_id`; `wh_doc.sale_id`; mở rộng view `v_sl_entry`; tính năng 2003–2011 |
| `00039_warehouse_count.sql` | Kiểm kê kho: `wh_count`, `wh_count_place`, `wh_count_line`, `wh_count_serial`; `wh_move.count_id`; tính năng 1715, 1716 |
| `00040_item_photo.sql` | Ảnh hàng: `wh_item.photo_id`, `sl_product.photo_id`. Bên chưa có ảnh dùng chung ảnh của bên đang nối; ảnh thu nhỏ còn 1000px trên máy người dùng trước khi gửi |
| `00041_sku_variant.sql` | Biến thể: `sl_product.attrs` (tên thuộc tính theo thứ tự trong tên biến thể "Trắng, M"), `sl_sku.photo_id`. SKU để trống thì tự đặt từ mã sản phẩm và tên biến thể (AT01-TRANG-M). 1718 và 2003 mặc định xem lưới ảnh, bấm vào ra màn chi tiết (`?id=`) |
| `00042_user_perm.sql` | `sys_dept_role` (nhóm quyền theo phòng ban), `sys_user_feature` (quyền riêng từng người); view `v_user_role`, `v_user_role_perm`, `v_user_perm` |
| `00043_feature_switch.sql` | `sys_feature.is_on`: tắt riêng từng màn; `v_feature_on` xét thêm cờ này |
| `00044_offline_book.sql` | Tính năng 1010; `sys_book_job` (lượt nạp, tiến độ, kết quả từng dòng), `sys_book_row` (dòng nào của sổ nào đã nạp thành chứng từ nào) |

Mỗi file có phần `-- +goose Down` để quay lui khi cần.

### 9.2 Migration dữ liệu ban đầu (từ Excel của khách)

| Dữ liệu | Cách nạp | Kiểm tra |
|---|---|---|
| Phòng ban, chức vụ | Import Excel qua 1203, 1204 | Trùng mã |
| Nhân viên | Import Excel qua 1201 (file mẫu có sẵn) | Trùng mã NV, phòng ban/chức vụ phải có trước, định dạng ngày, số điện thoại |
| Tài khoản người dùng | Tự tạo theo mã NV, mật khẩu tạm, bắt đổi lần đầu | |
| Đơn giá bốc xếp | Import Excel qua 1402 | Không chồng khoảng hiệu lực |
| Công tháng hiện tại (nếu chạy giữa kỳ) | Import bảng công → `att_record.source = IMPORT` | Ngày thuộc kỳ đang mở |

Thứ tự bắt buộc: **phòng ban → chức vụ → nhân viên → tài khoản → ca → lịch → đơn giá**.

---

## 10. API

Tất cả dưới `/api`, JSON, header `Authorization: Bearer <token>`. Lỗi trả về `{ "error": { "code": "...", "message": "..." } }`.

### 10.1 Chung

| Method | Đường dẫn | Mô tả |
|---|---|---|
| POST | `/auth/login` | Đăng nhập |
| POST | `/auth/refresh` | Làm mới token (cookie) |
| POST | `/auth/logout` | |
| GET | `/me` | Người dùng, nhân viên gắn kèm, danh sách mã tính năng + quyền, `modules` = phân hệ đang bật |
| GET/PUT | `/admin/modules` | Trạng thái / bật tắt phân hệ hoặc từng màn `{"14": false, "2004": false}` (1008) |
| GET/PUT | `/admin/roles/{id}/members` | Thành viên của nhóm quyền: `{users, depts}` (1002) |
| GET | `/admin/perm-people` | Mọi tài khoản, nhóm đang ở, số màn có quyền riêng (1002) |
| GET | `/admin/book` | Tải sổ Excel dự phòng, điền danh mục, tồn, công nợ lúc tải (1010) |
| GET/POST | `/admin/book/jobs`, `/admin/book/jobs/{id}` | Các lượt nạp; gửi file để đọc và dò trùng, chưa ghi gì |
| POST | `/admin/book/jobs/{id}/run` | Chạy nền lượt nạp; `{"force": [nhóm]}` là các chứng từ nghi trùng mà người nạp xác nhận vẫn ghi |
| GET/PUT | `/admin/users/{id}/perms` | Quyền theo nhóm và quyền riêng của một người (1002) |
| GET | `/features?q=` | Tìm tính năng theo mã / tên (cho Ctrl+K) |
| POST | `/files` | Tải file (multipart) |
| GET | `/files/{id}` | Lấy file (kiểm tra quyền) |

### 10.2 Meta CRUD

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/meta/{code}` | Khai báo SEARCH + SEARCHFLD + quyền của người dùng trên màn |
| GET | `/crud/{code}?page=1&size=50&sort=-join_date&f.emp_code=NV00&f.join_date=2026-01-01..2026-12-31` | Danh sách |
| GET | `/crud/{code}/{id}` | Một bản ghi |
| POST | `/crud/{code}` | Thêm |
| PUT | `/crud/{code}/{id}` | Sửa |
| DELETE | `/crud/{code}/{id}` | Xóa (mềm) |
| GET | `/crud/{code}/export` | Xuất Excel theo bộ lọc hiện tại |
| POST | `/crud/{code}/import` | Import Excel (trả kết quả kiểm tra trước, `?commit=true` mới ghi) |
| GET/PUT | `/admin/search/{code}` | Đọc / lưu khai báo (quyền 1004) |
| POST | `/admin/search/{code}/columns` | Lấy cột từ SQL (`LIMIT 0`) |

### 10.3 Nghiệp vụ

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/calendar?employee_id=&from=&to=` | Ca + việc + chấm công theo ngày (1301) |
| PUT | `/schedule` | Xếp ca hàng loạt `[{employee_id, work_date, shift_id}]` (1304) |
| GET/POST | `/tasks` | Danh sách / giao việc |
| PUT | `/tasks/{id}` | Sửa |
| POST | `/tasks/{id}/status` | Đổi trạng thái (của người nhận hoặc cả việc) |
| POST | `/tasks/{id}/comments` | Bình luận |
| GET | `/attendance/daily?date=&dept_id=` | Danh sách điểm danh (1101) |
| PUT | `/attendance/daily` | Lưu điểm danh hàng loạt |
| POST | `/attendance/check-in` · `/check-out` | Nhân viên tự khai |
| GET/POST | `/attendance/adjust` | Danh sách / tạo đơn bù (1102) |
| POST | `/attendance/adjust/{id}/approve` · `/reject` | Duyệt (1103) |
| GET | `/attendance/timesheet?period=2026-12&dept_id=` | Bảng công (1104), `?format=xlsx` |
| POST | `/attendance/periods/{period}/lock` · `/unlock` | Khóa kỳ (1106) |
| GET/POST | `/loading/trips` | Chuyến hàng (1401) |
| PUT | `/loading/trips/{id}` | Sửa (khi còn DRAFT) |
| POST | `/loading/trips/{id}/confirm` | Xác nhận, khóa chia tiền |
| GET | `/loading/rates/lookup?cargo=&dir=&unit=&date=` | Lấy đơn giá hiệu lực |
| GET | `/loading/summary?period=` | Tổng hợp (1403) |
| POST | `/loading/payments` | Trả ngay `{employee_id, worker_line_ids[]}` (1404) |
| POST | `/vehicle/uploads` | Tải nhiều ảnh (1501) |
| GET | `/vehicle/uploads?status=` | Hàng đợi + trạng thái |
| GET | `/vehicle/tickets/{id}` | Phiếu + ảnh + độ tin cậy + lỗi quy tắc (1502) |
| PUT | `/vehicle/tickets/{id}` | Lưu sửa của người soát |
| POST | `/vehicle/tickets/{id}/confirm` · `/reject` | |
| POST | `/vehicle/tickets/{id}/create-trip` | Tạo chuyến bốc xếp từ phiếu |
| GET | `/vehicle/report?from=&to=&group=day` | Báo cáo (1504) |
| POST | `/payroll/{period}/calculate` | Tính / tính lại (1603) |
| GET | `/payroll/{period}` | Bảng lương + dòng |
| POST | `/payroll/{period}/lock` | Khóa |
| GET | `/payroll/{period}/export` | Excel |
| GET | `/payroll/{period}/me` | Phiếu lương của tôi (1604) |
| POST | `/payroll/{period}/me/ack` | Nhân viên xác nhận / phản hồi phiếu lương `{status: CONFIRMED\|FEEDBACK, feedback}` (chỉ khi đã khóa) |
| POST | `/payroll/ack/{id}/reply` | Kế toán trả lời phản hồi `{reply}` (1603 E) |
| POST | `/tasks/{id}/checks` · PUT/DELETE `/tasks/{id}/checks/{cid}` | Checklist của việc `{content}` / `{done, content}` |
| GET | `/attendance/leave-balance?employee_id=&year=` | Quỹ phép năm: được hưởng / đã nghỉ / chờ duyệt / còn lại |
| GET | `/suggest/{key}?q=` | Gợi ý cho ô chữ theo khóa (mẫu + đã dùng gần đây) |
| GET | `/suggest/meta/{code}/{field}?q=` | Gợi ý cho ô chữ của màn Meta CRUD |
| POST | `/suggest/templates` | Lưu nhanh một nội dung làm mẫu `{key, content}` (1007 A) |
| GET/PUT | `/seasonal/days` | Công, kg, OT, ghi chú của người thời vụ theo ngày (1108) |
| GET/POST/PUT | `/seasonal/workers[/{id}]` | Người thời vụ và đơn giá |
| GET | `/seasonal/pay[/{id}]?from&to[&format=xlsx]` | Tiền công theo khoảng ngày (1605) |
| GET/POST | `/seasonal/payments` · POST `/seasonal/payments/{id}/cancel` | Trả lương, hủy phiếu trả |
| GET/POST/PUT | `/sales/orders[/{id}]` · POST `/sales/orders/{id}/cancel` | Phiếu xuất bán (2001) |
| GET | `/sales/debts[/{id}]` · PUT `/sales/debts/{id}` | Công nợ, sổ chi tiết, nợ đầu kỳ và hạn thanh toán (2002) |
| POST | `/sales/receipts` · `/sales/receipts/{id}/cancel` | Thu tiền, hủy phiếu thu (2002) |
| GET/POST | `/sales/shops[?id]` | Điểm bán, tính năng, bàn (2009) |
| GET/POST/DELETE | `/sales/products[?id]` · `/from-items` · `/template` · `/import` | Sản phẩm (2003) |
| GET/POST/DELETE | `/sales/prices` | Bảng giá, giá, khuyến mãi (2005) |
| GET | `/sales/catalog` · `/sales/serials` | Hàng, giá, tồn bán được và số seri của một điểm bán |
| GET/POST | `/sales/bills[/{id}]` · POST `/{id}/step`, `/deliver`, `/pay`, `/return`, `/einvoice` | Đơn bán (2010), hóa đơn quầy và trả hàng (2006) |
| GET/POST | `/sales/pos[?id]` · POST `/sales/pos/{id}/void`, `/move` | Bán tại quầy (2004) |
| POST | `/sales/shifts` · `/sales/shifts/{id}/close` | Mở, đóng ca |
| GET/POST | `/sales/kitchen` | Pha chế (2007) |
| GET | `/sales/warranty` · `/sales/report` | Tra bảo hành (2011), báo cáo (2008) |
| GET/POST | `/sales/customers` · GET `/sales/suggest` | Khách hàng dùng chung CRM; gợi ý loại hạt, giá gần nhất, nơi giao, xe |

---

## 11. Cấu trúc source & môi trường dev

```
HRM_OPS/
├── backend/
│   ├── cmd/server/main.go            # config, migrate (goose), bootstrap admin, router, worker, phục vụ SPA
│   │                                 # `hrm-ops migrate up|down|status` chạy riêng migration
│   ├── internal/
│   │   ├── config/                   # đọc .env (backend/.env hoặc ../.env)
│   │   ├── platform/                 # db (pgx, giờ VN), http helpers, lỗi, số chứng từ, audit, tham số, bỏ dấu
│   │   ├── auth/                     # login, JWT, refresh cookie, đổi mật khẩu, bootstrap admin
│   │   ├── rbac/                     # nạp quyền (cache 30s), phạm vi SELF/DEPT/ALL
│   │   ├── meta/                     # ENGINE SEARCH/SEARCHFLD: SQL builder, validator, hook, Excel import/export, 1004
│   │   ├── module/                   # khung ghép phân hệ: API + badge + tổng quan, chặn khi tắt (mục 18)
│   │   ├── files/                    # upload/tải file, kiểm quyền xem
│   │   ├── system/                   # menu theo quyền, khung badge & dashboard, 1002, 1008, hook 1001, options dùng chung
│   │   ├── hrm/                      # KHỐI HRM: attendance/ people/ (12) schedule/ task/ payroll/
│   │   ├── kho/                      # KHỐI KHO: loading/ vehicle/ wms/
│   ├── migrations/                   # 00001…00014 *.sql (goose, embed)
│   ├── web/                          # dist của frontend (make build copy vào để embed)
│   └── go.mod
├── frontend/
│   ├── src/
│   │   ├── app/                      # App, routes (mã → màn), auth context, theme, useMobile
│   │   ├── components/               # CrudView/ (Meta CRUD), FeatureSearch (Ctrl+K), PageHeader, common
│   │   ├── features/                 # system/ home/ · hrm/{attendance,schedule,tasks,payroll} · kho/{loading,vehicle,wms}
│   │   │                             #   mỗi khối có routes.tsx khai báo màn của mình
│   │   │                             #   mỗi màn tự đổi bố cục theo useMobile() (một component, hai bố cục)
│   │   ├── layout/                   # DesktopShell (sidebar dropdown) · MobileShell (app bar + tab bar + “Thêm”)
│   │   └── api/client.ts             # fetch + tự refresh token
│   ├── e2e/                          # Playwright: dựng dữ liệu qua giao diện + nghiệp vụ + mobile
│   ├── vite.config.ts                # cổng 5200, proxy /api → :5100, PWA
│   └── playwright.config.ts
├── deploy/                           # docker-compose.yml (db 5300, app 5100, caddy 5400/5443), Dockerfile, Caddyfile, backup.sh
├── scripts/e2e-reset-db.sh           # xóa sạch DB dev (chỉ cổng 5300) + migrate lại
├── Makefile                          # make db | be | fe | test | e2e | build | docker | up
├── .env.example
└── README.md
```

**Chạy dev:**

```bash
cp .env.example .env
make db      # PostgreSQL ở cổng 5300
make be      # backend http://localhost:5100 (tự migrate, tạo admin / ADMIN_PASSWORD, bắt đổi mật khẩu lần đầu)
make fe      # frontend http://localhost:5200
```

`.env.example` (rút gọn):

```
APP_PORT=5100
DB_URL=postgres://hrm:hrm@localhost:5300/hrm?sslmode=disable
DB_RO_URL=postgres://hrm_ro:hrm_ro@localhost:5300/hrm?sslmode=disable
JWT_SECRET=change-me
FILE_DIR=./data/files
TZ=Asia/Ho_Chi_Minh
ADMIN_PASSWORD=admin123
EXTRACTOR=none                # llm | none | auto (có LLM_API_KEY thì bật)
LLM_API_KEY=
LLM_MODEL=claude-opus-5-6
EXTRACT_WORKERS=2
WMS_URL=
COOKIE_SECURE=false           # true khi chạy HTTPS
```

---

## 12. Triển khai (deploy)

- **Build:** `make build` → build React → copy vào `backend/web` → `go build` ra **1 file `hrm-ops`** (đã nhúng frontend + migration).
- **Docker Compose** (`deploy/`): `db` (postgres:16, cổng ngoài 5300), `app` (distroless, user nonroot, chỉ nghe 127.0.0.1:5100), `caddy` (HTTPS tự động, cổng 5400/5443). `app` và `caddy` nằm trong profile `prod`: `make docker && make up`.
- **Bảo mật:** chỉ mở cổng HTTPS của Caddy (5443, hoặc map lại 443 trên server riêng); DB không mở ra ngoài; container chạy user không phải root; secret qua `.env` không commit.
- **Sao lưu:** `pg_dump` hằng đêm + thư mục file ảnh, giữ 14 bản.
- **Cập nhật phiên bản:** thay image → khởi động lại → migration tự chạy.

---

## 13. Kế hoạch thực hiện

Ước tính cho **1–2 dev**, mỗi giai đoạn kết thúc có bản chạy được để khách xem.

| Giai đoạn | Thời gian | Nội dung | Kết quả |
|---|---|---|---|
| 0. Khung | 4 ngày | Repo, Docker, migration, auth, RBAC, bảng mã, menu dropdown, Ctrl+K, **2 shell desktop + mobile, PWA** | Đăng nhập, menu theo quyền, cài được lên điện thoại |
| 1. Meta CRUD | 1 tuần | Engine SEARCH/SEARCHFLD, `<CrudView>`, màn 1004, import/export Excel; dựng 12xx, 1105, 1402, 1601, 1602 bằng khai báo | Toàn bộ danh mục + hồ sơ NS dùng được |
| 2. Lịch – việc – công | 1 tuần | 1301, 1302, 1303, 1304, 1101–1106 | Điểm danh, bù, duyệt, bảng công |
| 3. Xe hàng – bốc xếp | 1 tuần | 1501–1504 (worker, extractor, màn soát), 1401, 1403, 1404 | Chụp phiếu → soát → chuyến → chia tiền |
| 4. Lương – kho – nghiệm thu | 1 tuần | 1603, 1604, 1701, kiểm thử với dữ liệu thật, deploy | Lương nháp tháng đầu, chạy thật |

**Tổng: khoảng 5 tuần** (thêm ~0,5 tuần cho bố cục mobile riêng). Phần bóc tách phiếu cân là chỗ dễ trễ nhất (phụ thuộc chất lượng ảnh thực tế) nên làm sớm một bản thử ngay trong giai đoạn 1 với ảnh mẫu của khách.

---

## 14. Rủi ro & việc cần khách cung cấp

| # | Việc | Vì sao cần | Nếu chưa có |
|---|---|---|---|
| 1 | **20–30 ảnh phiếu cân thật** (nhiều mẫu, nhiều chất lượng) | Viết prompt, đo độ chính xác bóc tách | Làm với ảnh tự tạo, độ chính xác chưa đảm bảo |
| 2 | Đồng ý gửi ảnh phiếu ra dịch vụ AI bên ngoài | Bảo mật dữ liệu | Dùng OCR nội bộ, chính xác thấp hơn |
| 3 | Bảng đơn giá bốc xếp hiện hành | Tính tiền đúng | Nhập tay khi chạy |
| 4 | Cách tính lương đang dùng (file Excel hiện tại) | Đối chiếu công thức mục 7.7 | Dùng công thức mặc định |
| 5 | Danh sách nhân viên, phòng ban (Excel) | Migration ban đầu | |
| 6 | Hệ thống kho có API không | Giai đoạn 2 của 17xx | Chỉ liên kết + nhập số phiếu kho tay |
| 7 | Lái xe gửi ảnh qua kênh nào (Zalo cá nhân, nhóm Zalo, trực tiếp) | Chọn kênh nhận ảnh giai đoạn 2 | Điều phối tải ảnh lên web |

---

## 15. Thay đổi so với bản thiết kế 0.1 khi triển khai

Các điểm dưới đây đã được đồng ý (“mọi đề xuất và migration đều đồng ý”) và đã có trong code.

**Công nghệ & hạ tầng**

| Nội dung | Bản 0.1 | Thực tế |
|---|---|---|
| Cổng | 8080 / 5173 / 5432 | 5100 BE · 5200 FE · 5300 DB · 5400/5443 Caddy |
| Go | 1.23 | 1.26 |
| sqlc, validator, pg_query_go | Có | Không dùng (xem mục 3, 6.5) |
| Tài khoản admin | — | Khai báo trong file config `.env`: `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_MUST_CHANGE_PW` (bắt đổi mật khẩu lần đầu), `ADMIN_SYNC` (mỗi lần khởi động đặt lại mật khẩu / mở khóa / gán vai trò ADMIN theo config; tắt thì chỉ tạo khi DB chưa có người dùng). Dev: `admin / Admin@2026`, sync bật; mặc định prod (`.env.example`): `admin / admin123`, bắt đổi, sync tắt |
| Thu hồi phiên | — | `sys_user.token_version`: đổi mật khẩu / khóa tài khoản / sửa user → refresh token cũ hết hiệu lực |
| Tìm không dấu | — | Hàm `f_unaccent()` (extension `unaccent`, migration 00014); lọc LIKE và ô tìm Meta CRUD không phân biệt dấu |
| AI bóc tách | “vision LLM, nhiệt độ 0” | Claude Opus 5.6 + structured outputs + refusal fallback, không dùng temperature (mục 7.6) |

**Tính năng & dữ liệu**

- Thêm **1405 – Loại hàng** (Meta CRUD) để khai báo danh mục loại hàng dùng cho bảng giá 1402 và chuyến 1401.
- Thêm bảng `sys_module` (tên & thứ tự phân hệ cho menu) và SEARCH tra cứu `ROLE`, `MODULE` (chỉ dùng cho LOOKUP, không hiện menu).
- 1602 gồm 2 tab: **Phụ cấp** (SEARCH `1602`) và **Tạm ứng & khấu trừ** (SEARCH `1602D`). `sys_search.seq` quyết định thứ tự tab.
- `ctrl_type` thêm `MLOOKUP` (chọn nhiều, vd vai trò của user), `PASSWORD`, `DATETIME`. Hook 1001 băm mật khẩu, ghi `sys_user_role`.
- Cột bổ sung: `sys_user.must_change_pw, token_version`; `sys_param.group_code`; `sys_role.note`; `wk_shift.color`; `hr_document.doc_no`; `vt_ticket.touched` (các trường người soát đã kiểm tra); cột `created/updated_by/at`, `deleted_by` ở các bảng nghiệp vụ còn thiếu.
- Tham số mới: `LEAVE_WORK_VALUE` (công của ngày phép, mặc định 1), `ATT_EDIT_SAME_DAY` (1 = tổ trưởng chỉ sửa điểm danh trực tiếp trong ngày; ngày cũ phải qua 1102), `LD_ROUND_TO` (làm tròn chia tiền bốc xếp), `VT_CONF_GREEN/YELLOW`, `VT_MAX_AGE_DAYS`.
- Số chứng từ: `CV-YYMM-0001` (việc), `BC-YYMM-0001` (chấm công bù), `BX-YYMM-0001` (chuyến), `PC-YYMM-0001` (phiếu chi); mã NV tự sinh `NV0001` khi để trống.
- Chia tiền bốc xếp: các người sau làm tròn xuống theo `LD_ROUND_TO`, **phần lẻ dồn cho người đầu danh sách**, tổng luôn bằng thành tiền.
- Chuyến hủy/đã trả không sửa được; ghi đè đơn giá cần quyền 1401 E và bắt buộc lý do.
- Phiếu cân: “Tạo chuyến” trả về dữ liệu điền sẵn (ngày, xe, tài xế, KL tấn, loại hàng đoán theo tên hàng) để người dùng chọn đội rồi lưu — không tự tạo chuyến khi chưa có đội.
- Biển số tự chuẩn hóa: `29c 12345` → `29C-123.45`, `51C123456` → `51C1-234.56`, `30A1234` → `30A-1234`.
- Lương: khóa bảng lương (1603 P) **chỉ khi kỳ công đã khóa (1106)**; khi khóa, các dòng bốc xếp “vào lương” được đánh dấu đã trả (kiểm tra lại không bị trả tiền mặt trong lúc chờ). Mở khóa kỳ công bị chặn nếu bảng lương kỳ đó đã khóa. Phiếu lương 1604 chỉ hiện khi bảng lương đã khóa (kế toán xem được bản nháp). Thực lĩnh nháp có thể âm (vd tạm ứng lớn) — để kế toán xử lý.
- Cập nhật app: service worker giữ sẵn giao diện nên lần tải đầu sau khi lên bản vẫn là bản cũ. `UpdateNotice` tự tải lại nếu vừa mở trang, còn đang làm dở thì hiện nút "Tải lại".
- Vẽ kệ, khu (1719, chế độ sửa): bộ công cụ bên trái; kéo để vẽ (độ dài ra số khoang, kéo dọc ra kệ dọc), bấm để đặt cỡ có sẵn. Kệ, khu được tạo ở `wh_unit` ngay khi vẽ, chỗ đứng chỉ giữ khi lưu sơ đồ.
- Sơ đồ kho (1719): bản vẽ ở `wh_layout`, mỗi kho hoặc khu có vị trí con một bản; chỉ lưu chỗ đứng, hướng và vùng vẽ, còn dài × sâu của kệ luôn lấy từ `wh_unit`. Chưa lưu thì tự xếp thành hàng. Lưu kiểm đè nhau, ngoài khung 200 × 200 m và người khác vừa lưu (`rev`). Bản đang sửa giữ trong bộ nhớ khi chuyển màn. 3D dùng three.js, chỉ tải khi mở. Không có RFID, sơ đồ nhiều kho trên một mặt bằng, vùng gấp khúc, nhập / xuất tệp sơ đồ, xem phiếu trên sơ đồ.
- 1702 (đồng bộ WMS) đã ẩn: kho được làm thẳng trong app ở 1711–1718.

## 16. Kiểm thử

| Loại | Lệnh | Nội dung |
|---|---|---|
| Unit test Go | `make test-be` | Chia tiền (bất biến tổng), công/OT/ký hiệu bảng công, công thức lương 7.7, quy tắc phiếu cân & chuẩn hóa biển số & đọc số kiểu VN, chặn SQL nguy hiểm, chuyển đổi import Excel, bỏ dấu, làm tròn |
| Unit test FE + typecheck | `make test-fe` | Vitest + `tsc` |
| E2E (Playwright) | `make e2e` (cần `make be` + `make fe` đang chạy) | **Xóa sạch DB dev rồi dựng toàn bộ dữ liệu bằng giao diện** như người dùng thật (phòng ban, chức vụ, 7 nhân viên, 5 tài khoản theo vai trò, bảng giá, phụ cấp), sau đó: xếp ca bằng “cọ”, giao việc, vào ca, điểm danh tổ, xin & duyệt chấm công bù, ghi chuyến (tự tra giá, chia tiền), chi tiền mặt, tải & soát phiếu cân → tạo chuyến, kiểm tra phân quyền, giao diện điện thoại (Pixel 7), khóa công → tính & khóa lương → nhân viên xem phiếu lương. Từ v0.3 thêm: chọn gợi ý/mẫu, lưu mẫu từ ô nhập, màn 1007, điểm GPS 1107 + vào ca có vị trí giả lập, quỹ phép, checklist, cảnh báo nhân sự ở Tổng quan, phản hồi → trả lời → xác nhận phiếu lương. 25 kịch bản; ảnh chụp màn hình lưu ở `frontend/e2e-shots/` |

| Bật / tắt phân hệ (Playwright) | `make e2e`, hoặc `npx playwright test --project=modules --no-deps` | Tắt Kho → HRM vẫn chạy, API kho trả 403, bật lại dữ liệu còn nguyên; tắt HRM → Kho vẫn chạy; tắt 11 kéo 16. 3 kịch bản |
| Kiểm tra bố cục (Playwright) | `npx playwright test --project=layout` | Mở 36 màn ở 1440 / 1024 / 800 px và điện thoại 390 px, mở cả form/drawer; báo lỗi tràn ngang, phần tử lấn khung, ô nhập hẹp < 64 px, nhãn bẻ dòng, nút bẻ dòng. Ảnh ở `frontend/e2e-shots/layout/`, danh sách lỗi `issues.json`. 4 kịch bản |

Tổng hiện tại: **32 kịch bản Playwright**; unit test Go (9 gói) và Vitest đạt.

Tài khoản sau khi chạy e2e: admin lấy từ `.env` (dev: `admin / Admin@2026`); `quanly`, `ketoan`, `dieuphoi`, `nv.an`, `bx.boc` mật khẩu `Hrm@2026`.

## 17. Tính năng bổ sung (tham khảo các hệ thống hiện có)

Đối chiếu với các phần mềm HRM phổ biến ở Việt Nam ([MISA AMIS HRM](https://amis.misa.vn/amis-hrm), [MISA AMIS Chấm công](https://amis.misa.vn/amis-cham-cong/), [Base HRM](https://help.base.vn/support/solutions/articles/63000286459-base-hrm-settings-how-to-set-up-checkin-via-mobile), [Fastwork](https://helpfastcons.fastwork.vn/huong-dan-module-khac/module-hrm/nhan-su/thiet-lap/phan-quyen-truy-cap/cau-hinh-tai-khoan-nhan-thong-bao-ve-cac-canh-bao-trong-ho-so-nhan-su)), những tính năng sau phù hợp quy mô HRM-Ops và đã được thêm. Các tính năng lớn hơn (tuyển dụng, KPI, BHXH điện tử, chấm công khuôn mặt / Wi-Fi) để giai đoạn sau.

### 17.1 Gợi ý nội dung & mẫu câu (mọi ô chữ / mô tả)

Lý do: nội dung lặp lại nhiều (lý do bù công, ghi chú chuyến, bình luận việc…). Mọi ô chữ tự do hiện danh sách gợi ý khi bấm vào hoặc khi gõ (lọc không dấu); người dùng chọn rồi sửa tiếp được.

- **Hai nguồn, mẫu đứng trước:** *Mẫu* (bảng `sys_text_template`, do HR/Admin soạn ở **1007**) và *Đã dùng gần đây* (lấy từ dữ liệu thật, sắp theo số lần dùng). Tối đa 12 dòng, dành tối đa nửa số dòng cho lịch sử; bỏ trùng không phân biệt hoa thường.
- **Sửa mẫu ở đâu:** màn **1007 – Mẫu nội dung gợi ý** (Meta CRUD): chọn *ô áp dụng* (khóa gợi ý), nội dung, thứ tự, bật/tắt. Ngoài ra trong ô nhập có nút **“+ Lưu nội dung này làm mẫu”** (cần quyền 1007 A) và **“Quản lý mẫu”** mở thẳng 1007.
- **Khóa gợi ý:** khóa cố định cho các màn code tay (danh sách dưới) và khóa `meta:<SEARCH>.<field>` cho mọi trường của màn Meta CRUD. View `v_suggest_key` gộp cả hai để 1007 chọn được; tên hiển thị lấy từ `sys_suggest_key`.

| Khóa | Ô áp dụng | Lịch sử lấy từ |
|---|---|---|
| `task.title`, `task.description`, `task.check`, `task.comment` | Giao việc / chi tiết việc | `wk_task`, `wk_task_check`, `wk_task_comment` (bình luận: chỉ của chính mình) |
| `adj.reason`, `adj.reject` | Chấm công bù / duyệt | `att_adjust_request` (lý do: chỉ của chính mình) |
| `att.note` | Điểm danh | `att_record.note` |
| `trip.plate`, `trip.driver`, `trip.note`, `trip.override` | Chuyến bốc xếp | `ld_trip` |
| `pay.note` | Phiếu chi bốc xếp | `ld_payment` |
| `vt.customer`, `vt.goods`, `vt.driver`, `vt.note` | Phiếu cân | `vt_ticket` |
| `payslip.feedback`, `payslip.reply` | Phản hồi / trả lời phiếu lương | `py_payslip_ack` (phản hồi: chỉ của chính mình) |
| `meta:<SEARCH>.<field>` | Mọi trường chữ của Meta CRUD | Chính bảng của SEARCH, **áp đúng phạm vi quyền** (SELF/DEPT/ALL) như danh sách |

- **Bảo mật:** gợi ý lịch sử chỉ trả về khi người dùng có quyền xem tính năng nguồn; với phạm vi khác ALL chỉ lấy bản ghi do chính mình tạo; các ô riêng tư (lý do bù công, bình luận, phản hồi lương) luôn chỉ lấy của chính mình. Meta CRUD **không gợi ý** cho trường nhạy cảm/định danh (mã, số, email, điện thoại, CCCD, tài khoản ngân hàng, họ tên, mật khẩu) và trường tiêu đề của SEARCH.
- **Cấu hình trường Meta:** `sys_searchfld.suggest` — để trống = tự động (TEXT/TEXTAREA không có regex, không thuộc nhóm nhạy cảm), `true` = bật, `false` = tắt. Chỉnh ở 1004, cột “Gợi ý”.

### 17.2 Chấm công bằng điện thoại có định vị (GPS)

Như AMIS Chấm công / Base Checkin: khai báo **điểm chấm công** ở **1107** (tên, địa chỉ, vĩ độ, kinh độ, bán kính m). Khi nhân viên bấm Vào ca / Tan ca trên 1101, trình duyệt gửi vị trí; hệ thống tìm điểm gần nhất và ghi `in_/out_ lat, lng, acc_m, dist_m, site_id, geo` (`OK` / `OUTSIDE` / `NO_GPS`).

- Tham số `ATT_GEO_MODE`: `OFF` (không hỏi vị trí), **`WARN`** (mặc định: vẫn cho chấm, gắn cờ “ngoài vùng” cho quản lý xem), `BLOCK` (chặn khi ngoài vùng hoặc không có vị trí). Chưa khai báo điểm nào thì coi như `OFF`.
- Dung sai = min(độ chính xác GPS, 100 m) để tránh từ chối oan khi GPS trôi.
- Màn 1101 của quản lý có cột **Vị trí** (tên điểm, khoảng cách, cờ ngoài vùng).

### 17.3 Quỹ phép năm

Theo Bộ luật Lao động 2019 (Điều 113: 12 ngày/năm, tính theo tỷ lệ số tháng làm việc; Điều 114: cứ đủ 5 năm thêm 1 ngày):

- Được hưởng = `LEAVE_DAYS_PER_YEAR` × số tháng làm trong năm / 12 (làm tròn 0,5) + 1 ngày cho mỗi `LEAVE_SENIORITY_YEARS` năm thâm niên (tính đến 31/12).
- Đã nghỉ = số ngày `LEAVE` trong `att_record` của năm; chờ duyệt = đơn bù trạng thái Phép đang chờ.
- Hiện ở thẻ “Phép năm” trên 1101 và khi chọn “Phép” trong đơn 1102 (cảnh báo nếu vượt). API `/attendance/leave-balance`.

### 17.4 Cảnh báo nhân sự ở Tổng quan

Như nhắc hạn hợp đồng của [AMIS](https://amis.misa.vn/263923/tao-lich-nhac-han-hop-dong-tren-phan-mem/) và cảnh báo hồ sơ của Fastwork. Thẻ **Cảnh báo nhân sự** trên trang chủ, theo đúng phạm vi quyền:

- **Hợp đồng sắp hết hạn** (1202): hợp đồng mới nhất của nhân viên đang làm, `end_date` trong `HR_ALERT_DAYS` ngày (mặc định 30) hoặc đã quá hạn.
- **Giấy tờ sắp hết hạn** (1206) — thay cho khối giấy tờ cũ.
- **Sinh nhật** trong 30 ngày tới (1201).

### 17.5 Nhân viên xác nhận / phản hồi phiếu lương

Như ứng dụng [AMIS](https://apps.apple.com/us/app/id627409980): khi bảng lương đã khóa, nhân viên ở 1604 bấm **Xác nhận đúng** hoặc **Phản hồi / thắc mắc** (có gợi ý mẫu). Kế toán thấy cột **Nhân viên xác nhận** ở 1603 và **Trả lời**; nhân viên xem câu trả lời ngay trên phiếu rồi xác nhận. Bảng `py_payslip_ack` (một dòng / phiếu lương). Phản hồi mới sẽ xóa câu trả lời cũ để kế toán xử lý lại.

### 17.6 Checklist trong công việc

Mỗi việc có danh sách việc con (`wk_task_check`): người giao, người nhận hoặc người có quyền sửa 1302 thêm / tick / xóa; thanh tiến độ `đã xong / tổng` hiện ở chi tiết việc, danh sách, Kanban và “Việc của tôi”. Mục checklist có gợi ý `task.check`.

### 17.7 Sửa lỗi & cải thiện giao diện trong đợt này

- Bố cục: drawer 1004 rộng hơn và chia cột theo màn hình; tiêu đề bảng không bẻ dòng, bảng cuộn ngang; 1101 không tràn ngang; nút trạng thái điểm danh khi đã khóa đọc rõ; Kanban cuộn ngang khi hẹp.
- 1302 với phạm vi ALL trả lỗi (tham số thừa) → đã sửa. Ô tìm nhanh Meta CRUD của ROLE/MODULE lỗi tham số → đã sửa.
- Chặn thêm `SELECT INTO`, `pg_terminate_backend`, `set_config` trong SQL khai báo SEARCH.
- Ô số đọc được cả kiểu VN và kiểu máy (`1.234.567`, `21,5`, `1.234,5`, `21.0368`); tọa độ lat/lng không nhóm nghìn.

## 18. Tách khối HRM / Kho và bật / tắt phân hệ

Vẫn là một ứng dụng, một DB; hai khối tách ở code và bật / tắt độc lập khi đang chạy.

| Khối | Phân hệ |
|---|---|
| HRM | 11 Chấm công, 12 Nhân sự, 13 Lịch & công việc, 16 Lương |
| Kho | 14 Bốc xếp, 15 Kiểm kê xe hàng, 17 Kho (WMS) |
| CRM | 18 Khách hàng, cơ hội và chăm sóc |
| ERP | 19 Đề nghị mua hàng |
| Hệ thống | 10 — luôn bật (ràng buộc ở DB) để còn chỗ bật lại |

**Trạng thái.** Công tắc là `sys_module.is_enabled`. “Bật / Tắt cả khối” ở 1008 chỉ là đổi công tắc của mọi phân hệ trong khối. Phân hệ *chạy thật* (`v_module_on`) khi nó bật và mọi phân hệ trong `requires` cũng bật. Hiện chỉ có 16 cần 11 (khóa lương cần khóa kỳ công).

**Từng màn.** `sys_feature.is_on` là công tắc riêng của một màn (nút **Từng màn** ở 1008), khác `is_active` là màn tự ẩn khi chưa điểm bán nào dùng. Màn tắt riêng thì ẩn khỏi menu và API đòi quyền của màn đó trả 403 `MODULE_DISABLED`; các màn khác trong phân hệ vẫn chạy. Tắt 2005 chỉ khóa màn sửa giá: bảng giá và khuyến mãi đã khai vẫn được tính khi bán. Màn của phân hệ Hệ thống không tắt được.

**Sổ Excel dự phòng (1010).** Mẫu `backend/internal/system/so-du-phong.xlsx` do `scripts/so-du-phong-mau.py` dựng; `book.go` điền danh mục rồi cho tải. `book_import.go` đọc sổ, `book_dup.go` dò trùng.
- *Ghi:* mỗi chứng từ gọi đúng API của màn tương ứng ngay trong máy chủ, bằng quyền của người nạp. Trừ kho, công nợ, khóa kỳ công giữ nguyên quy tắc. Ngày chứng từ lấy theo sổ (`platform.WithBookDay`), hóa đơn không gắn vào ca đang mở. Thứ tự: theo ngày, trong ngày thì nhập kho, bán, xuất.
- *Không ghi hai lần:* sổ có mã riêng. Khóa là mã sổ + tên quầy + trang + số dòng, nên nạp lại cùng file bỏ qua dòng đã nạp; dòng đã nạp mà đổi nội dung thì báo lỗi, sửa trên web. Máy chủ tắt giữa chừng thì bấm Nạp tiếp sau 90 giây.
- *Nghi trùng:* giữ lại, không nạp tới khi người nạp chọn Vẫn nạp. Bán hàng: cùng ngày, điểm bán, mặt hàng, số lượng và lệch giờ không quá 30 phút (không ghi giờ thì phải đúng số tiền); tính cả đơn chưa thu tiền. Kho: cùng ngày, kho, loại, hàng, số lượng. Bốc xếp: cùng ngày, chiều, biển số, số lượng. Thu nợ: cùng ngày, khách, số tiền. Còn so với dòng ghi đúp trong sổ và dòng chép từ sổ khác. Chấm công đã có trên web thì không ghi đè. Công của ngày đã qua thành khai báo bù 1102 chờ duyệt (theo `ATT_EDIT_SAME_DAY`). Dò lại lần nữa lúc bấm Nạp.
- *Không nạp:* chuyển kho, hàng theo serial, thu chi ngoài thu nợ khách (web chưa có sổ quỹ). VAT không có trong sổ, hóa đơn nạp vào có VAT bằng 0.

**Danh mục dùng chung.** `sys_feature.shared_with` liệt kê phân hệ giữ cho màn đó còn mở dù phân hệ chứa nó tắt: 1201 / 1203 / 1204 (cho 11, 13, 14, 16), 1205 (cho 16), 1105 (cho 13). Menu gom chúng vào nhóm “Danh mục dùng chung”.

**Chặn ở đâu.**

- `rbac.Load` chỉ nạp quyền của tính năng có trong `v_feature_on` → Meta CRUD, file, gợi ý, menu tự ẩn theo. Quyền đã cấp trong 1002 không bị xóa (hiện nhãn “phân hệ đang tắt”).
- `module.Mount` chặn mọi API của phân hệ tắt: 403 `MODULE_DISABLED`.
- Worker bóc tách không lấy ảnh mới khi 15 tắt; ảnh nằm chờ đến khi bật lại.
- Có hiệu lực ngay ở backend; tab đang mở cập nhật menu trong khoảng 1 phút. Mỗi lần đổi được ghi ở 1006.

**Chỗ hai khối chạm nhau.** Chỉ còn một điểm trong code: bảng lương lấy tiền bốc xếp qua interface `payroll.PieceWork`, do `loading.PayrollSource` cung cấp và ghép ở `main.go`.

- Tắt 14: chuyến đã xác nhận trước đó mà chưa trả **vẫn được tính vào lương**, vì là tiền còn nợ người lao động.
- Tắt 16: chuyến mới chỉ chọn được tiền mặt; dòng “vào lương” chưa trả chi tiền mặt được ở 1404 (đã chi thì không vào lương nữa).

**Thêm phân hệ mới.** Tạo gói trong `internal/<khối>/`, viết `Module()` trả về mã, API, badge, tổng quan; thêm vào danh sách `mods` ở `main.go`; thêm dòng `sys_module` (kèm `group_code`) và `sys_feature` bằng migration; khai báo màn ở `features/<khối>/routes.tsx`.

---

## 19. CRM và đề nghị mua hàng

Được ưu tiên từ các mẫu phổ biến của [Odoo CRM](https://www.odoo.com/app/crm) (pipeline, dự báo giá trị, lịch hoạt động/follow-up) và chu trình mua của [ERPNext](https://docs.frappe.io/erpnext/purchase-order) (yêu cầu nội bộ trước khi cam kết đặt hàng). Hai khối bật/tắt độc lập ở 1008.

### 19.1 CRM (phân hệ 18)

- **1801 Khách hàng**: danh bạ doanh nghiệp, thông tin liên hệ, ngành, địa chỉ, ghi chú và người phụ trách.
- **1802 Cơ hội & chăm sóc**: pipeline Kanban kéo thả Mới → Đủ điều kiện → Đã báo giá → Thành công / Thất bại; theo dõi xác suất, giá trị dự kiến, ngày chốt; ghi lý do khi thất bại. Tổng quan có dự báo có trọng số (giá trị × xác suất).
- Lịch chăm sóc gồm gọi điện, họp, email và việc cần làm; có hạn, ghi chú và trạng thái hoàn tất. Badge nhắc hoạt động đến hạn trong 24 giờ.
- Điểm ưu tiên cơ hội là heuristic minh bạch, không phải AI: bắt đầu từ xác suất, cộng điểm khi follow-up quá hạn/chưa có lịch hoặc ngày chốt sắp tới/đã qua; giới hạn 100 và hiển thị lý do.
- Các bảng `crm_customer`, `crm_opportunity`, `crm_activity`; API kiểm tra phạm vi quyền và xác thực dữ liệu trước khi ghi.

### 19.2 Đề nghị mua hàng (phân hệ 19)

- **1901** tạo đề nghị với ngày cần hàng, lý do và một hoặc nhiều dòng hàng (số lượng, đơn vị, đơn giá ước tính).
- Luồng: Nháp → Gửi duyệt → Đã duyệt / Từ chối. Từ chối bắt buộc ghi lý do; người tạo không thể tự duyệt đề nghị của mình.
- Kết quả duyệt tạo thông báo cho người đề nghị; badge hiện số đề nghị chờ duyệt trong phạm vi.
- **1903** lưu được nhiều báo giá cho một đề nghị đã duyệt, bao gồm giá từng dòng, hiệu lực, ngày giao dự kiến, điều khoản thanh toán và thông tin liên hệ nhà cung cấp. Màn so sánh hiển thị tổng báo giá và cho chọn duy nhất một báo giá còn hiệu lực; chọn báo giá tạo thông báo.
- Giá trên mỗi dòng báo giá không được vượt mức ước tính đã duyệt. Báo giá đã lưu là bất biến; có thể thêm bản báo giá mới trước khi lập đơn.
- **1904** quản lý danh mục nhà cung cấp dùng chung. Mã số thuế không được trùng; nhà cung cấp đã có lịch sử báo giá được ngừng hoạt động thay vì xóa. Báo giá lưu snapshot thông tin liên hệ để bảo toàn lịch sử; điều khoản mặc định được điền từ danh mục nhưng có thể chỉnh cho từng báo giá.
- **1902** chỉ lập đơn từ báo giá đã chọn, phát hành đơn và ghi nhận một hoặc nhiều đợt nhận hàng. Số lượng nhận được kiểm tra để không vượt số lượng đặt; trạng thái chuyển từ Đã phát hành → Nhận một phần → Đã nhận đủ.
- Mỗi đợt nhận có số phiếu, người lập, thời điểm, dòng hàng, ghi chú và số chứng từ WMS tùy chọn; người đề nghị nhận thông báo. Đơn và phiếu nhận được lưu để tra cứu lịch sử.
- **1905** ghi nhận số hóa đơn nhà cung cấp, ngày hóa đơn/ngày đến hạn, số lượng và đơn giá theo từng dòng PO. Đối chiếu tổng lượng hóa đơn không vượt lượng đã đặt và đã nhận, đồng thời đơn giá phải khớp PO; sai lệch được lưu với trạng thái ngoại lệ và lý do để kiểm tra thủ công. Việc ghi nhận hóa đơn không tạo bút toán kế toán hoặc lệnh thanh toán.
- Đây là lớp theo dõi mua hàng, **chưa đồng bộ/hạch toán tồn kho hoặc kế toán**. Số chứng từ WMS chỉ là tham chiếu, không tự thay đổi tồn kho. Danh mục nhà cung cấp được quản lý ở 1904; cần tích hợp theo API thực tế của WMS trước khi tự động ghi nhận nhập kho.

### 19.3 Phân quyền

Theo yêu cầu triển khai, migration 00021 cấp V/A/E/D/P/X và phạm vi ALL trên 1801, 1802, 1901; migration 00022–00025 cấp quyền riêng trên 1902–1905 cho các vai trò hiện có. Các module HRM và dữ liệu lương không bị thay đổi quyền. Quy tắc tách người tạo và người duyệt đề nghị vẫn được giữ.

---

## 20. Người làm thời vụ (1108, 1605)

- Người thời vụ là hồ sơ nhân viên không có tài khoản, đánh dấu ở `tv_worker`; thêm nhanh chỉ cần tên.
- Tiền ngày = công × giá ngày + giờ OT × giá giờ + kg × giá kg. Đơn giá được chép vào từng ngày lúc chấm; đổi giá có thể chọn áp cho các ngày chưa trả.
- Trả theo khoảng ngày bất kỳ, có trừ tạm ứng. Mỗi ngày chỉ nằm trong một phiếu trả; ngày đã trả bị khóa ở mọi màn chấm công. Hủy phiếu (cần lý do) thì ngày công trở lại chưa trả.
- Không tính ở bảng lương 1603. Tiền bốc xếp của họ trả tiền mặt ở 1404.
- Chấm bù ngày cũ cần quyền Duyệt 1108 và kỳ công chưa khóa; người khác theo `ATT_EDIT_SAME_DAY`.

## 21. Xuất bán hàng và công nợ (phân hệ 20)

- **2001 Phiếu xuất bán**: khách mua, nơi giao, xe, nhiều dòng hàng. Mỗi dòng: số bao × kg/bao + kg lẻ = tổng kg; × đơn giá/kg = thành tiền; cộng VAT nếu có. Tổng hợp theo khách và theo loại hạt, xuất Excel.
- **2002 Công nợ**: còn nợ = nợ đầu kỳ + tiền các phiếu xuất − tiền đã thu, luôn tính lại từ chứng từ. Tiền thu trừ vào phiếu cũ nhất trước; có hạn thanh toán thì tính được phần quá hạn. Có sổ chi tiết và Excel đối chiếu.
- Phiếu xuất, phiếu thu không xóa mà hủy kèm lý do. Hủy phiếu xuất không tự hủy tiền đã thu. Gửi lặp do mạng chậm không tạo phiếu trùng (`client_key`).
- Khách hàng dùng chung danh bạ CRM (`crm_customer`), nên tắt CRM vẫn bán hàng được.
- Quyền mặc định: ADMIN, ACCOUNTANT đủ quyền; SALES lập phiếu và xem công nợ; DISPATCH lập phiếu, không xem công nợ.
- Phiếu 2001 không trừ tồn kho. Bán có trừ kho dùng 2010 hoặc 2004.

### 21.1 Bán hàng nhiều ngành (2003–2011)

Hướng dẫn sử dụng: `docs/huong-dan-ban-hang.md`.

- **Điểm bán** (`sl_shop`) giữ mẫu ngành, danh sách tính năng bật, kho lấy hàng và nhóm hàng được bán. Sản phẩm, khách, kho, công nợ dùng chung. Màn 2004, 2006, 2007, 2011 tắt sẵn, tự bật khi có điểm bán cần đến.
- **Sản phẩm** có bốn loại: hàng hóa, món pha chế (trừ nguyên liệu), combo (trừ từng món), dịch vụ (không trừ kho). Mỗi cỡ màu là một `sl_sku` nối với một mặt hàng kho. Mọi số lượng quy về đơn vị gốc.
- **Giá**: giá riêng của khách → bảng giá của khách → giá niêm yết, có mức theo số lượng và thời hạn. Máy chủ tính lại, không tin số từ trình duyệt.
- **Đơn bán (2010)**: báo giá → chốt (giữ hàng) → giao nhiều đợt. Kho trừ và công nợ tăng khi giao. Vượt hạn mức nợ thì chờ duyệt.
- **Bán tại quầy (2004)**: kho trừ khi thu tiền. Mỗi đơn có số `rev`; hai máy cùng sửa thì máy sau nhận 409 và tải lại. Món đã gửi pha chế bị khóa, bớt phải có lý do.
- **Kho**: bán hàng sinh phiếu xuất kho thật (`wh_doc.sale_id`), theo lô gần hết hạn trước; phiếu này không sửa, xóa tay ở 1713. Trả hàng sinh phiếu nhập lại.
- **Mã tự đặt**: mã mặt hàng, mã kho, mã sản phẩm để trống thì máy tự đặt (`VT`, `KHO`, `SP`), bỏ qua mã đã có người tự đặt.
- **Kho chưa chia khu, kệ** (theo nfactory, R28, R29): chính kho là chỗ cất. Phiếu nhập tự đặt mọi dòng vào kho, tự xếp chỗ vẫn chạy và vẫn tính sức chứa của kho; kiểm kê, nhập tồn từ Excel (để trống mã vị trí) cũng dùng được. Thêm khu, kệ sau thì hàng cũ nằm lại ở kho, 1717 nhắc số lô chưa lên kệ, đưa lên kệ bằng phiếu chuyển (1714). Còn phiếu đang mở cất thẳng vào kho thì chưa cho chia.
- **Chọn lại mặt hàng đã có trong phiếu**: cộng thêm 1 vào dòng cũ. Cần dòng riêng (lô khác, chỗ khác) thì bấm nút chép dòng.
- Gửi lặp không tạo chứng từ trùng (`client_key`). Phiếu thu, trả hàng không xóa.
- Chưa phát hành hóa đơn điện tử (chỉ ghi lại số), chưa bán được khi mất mạng.

## 22. Bảng trên điện thoại

`components/DataTable.tsx` thay `Table` của antd: máy tính là bảng, màn ≤ 760px là thẻ. Cột khai báo vị trí trên thẻ bằng `m` (`title`, `sub`, `right`, `tag`, `wide`, `action`, `hide`…). `e2e/layout.spec.ts` báo lỗi nếu có vùng phải kéo ngang trên điện thoại.

## 23. Tài khoản tự tạo từ hồ sơ nhân sự

- Thêm hồ sơ ở 1201 (gõ tay hoặc import) là tạo luôn tài khoản trong cùng giao dịch: tên đăng nhập viết tắt từ họ tên (Nguyễn Văn Bách → `bachnv`; tên hai chữ lấy hai chữ cái đầu của họ: Trần Anh → `anhtr`; trùng thì thêm số: `bachnv2`; tài khoản cũ giữ nguyên), chỉ vai trò EMPLOYEE, bắt đổi mật khẩu lần đầu. Ai có quyền thêm ở 1201 là tạo được; vai trò khác gán ở 1001.
- Mật khẩu tạm ngẫu nhiên chỉ hiện một lần, không ghi vào DB hay nhật ký. Mất thì đặt lại ở 1001.
- Loại NV “Thời vụ” không tự tạo. Nút **Tạo tài khoản** ở 1201 tạo cho hồ sơ cũ và người thời vụ (`GET /api/hr/accounts/missing`, `POST /api/hr/accounts`).
- Chuyển “Nghỉ việc” hoặc xóa hồ sơ thì tài khoản bị khóa và đăng xuất ngay, trừ tài khoản có vai trò ADMIN. Đi làm lại thì mở khóa ở 1001.

## 24. Tin nhắn (phân hệ 21)

- **2101 Tin nhắn** (mọi vai trò), **2102 Đội trong tin nhắn** (mặc định chỉ ADMIN). Code: `backend/internal/chat`, `frontend/src/features/chat`, bảng `chat_*` (migration 31).
- **Sửa ảnh trước khi gửi**: chọn hoặc dán ảnh thì mở khung xem trước, cắt (tự do, theo tỉ lệ), xoay, lật, vẽ, thêm chữ, hoàn tác. Xử lý ngay trên máy người gửi (`Editor.tsx`, `edit.ts`); ảnh không sửa đi như cũ, ảnh động không sửa được.
- **Ảnh hàng** (sản phẩm, biến thể, mặt hàng kho) dùng chung khung sửa ảnh trên: chọn ảnh xong mở khung cắt, sửa rồi bấm **Dùng ảnh này**; ảnh đã lưu bấm **Cắt, sửa** để chỉnh lại (`Photo.tsx`).
- **Dữ liệu mẫu quán cà phê**: `node scripts/quan-ca-phe-du-lieu-mau.mjs` thao tác trên màn hình, dựng 2 kho, 23 nguyên liệu, phiếu nhập, 30 món có ảnh vẽ minh họa và định lượng, điểm bán 12 bàn, khuyến mãi, hóa đơn mẫu. Chạy lại không nhân đôi.
- Ba loại phòng: `TEAM` nội bộ đội; `ASK` một người hỏi một đội, cả đội cùng thấy và một người **Nhận trả lời** (`NEW → DOING → DONE`, hỏi tiếp thì về `NEW`); `DM` hai người.
- Thành viên đội = theo vai trò, theo phòng ban (gồm phòng con), hoặc thêm tay. Đội có sẵn: Toàn công ty (chỉ trưởng đội / quản trị gửi), Đội xe (**phải tự thêm người**), Kế toán, Nhân sự, Kho, Admin. Người mới vào đội xem được tin cũ của đội.
- **Quyền đọc chỉ có một nguồn: view `v_chat_room_user`.** ADMIN không đọc được phòng mình không thuộc về; tự thêm mình vào đội thì đội thấy một dòng thông báo và có nhật ký. User `hrm_ro` (SQL ở 1004) không đọc được bảng `chat_*`, và 1004 không nhận bảng `chat_*` làm bảng ghi. Tệp đính kèm chỉ mở được bởi người trong phòng.
- Nội dung lưu dạng thường trong DB (không mã hóa đầu cuối): người có quyền vào DB hoặc bản sao lưu đọc được.
- Gửi qua API thường kèm `client_key` chống trùng; máy chủ ghi DB xong mới báo qua WebSocket `/api/chat/ws` (token gửi ở tin đầu, không nằm trên URL). WebSocket chỉ báo "phòng này có thay đổi"; máy khách lấy phần thiếu theo `after_rev`, nên mất mạng rồi nối lại không sót tin. Mất WebSocket thì tự hỏi lại mỗi 8 giây.
- Hub nằm trong bộ nhớ một tiến trình. Chạy nhiều bản app thì phải thêm kênh chung (vd PostgreSQL `LISTEN/NOTIFY`).
- Thu hồi trong 24 giờ, xóa hẳn nội dung. Tìm kiếm không dấu bằng `f_unaccent` + `pg_trgm`.
- **Thẻ**: gửi chuyến hàng (1401), phiếu cân (1502), công việc (1302/1303) vào tin. Phân hệ khai báo qua `module.Module.Cards`; thông tin chụp lại lúc gửi, **không có số tiền**. Người gửi phải xem được bản ghi; người nhận chỉ bấm mở được khi có quyền màn đó.
- **Từ một tin**: chuyển tiếp sang đội / người khác (ghi tên người gửi gốc); giao thành việc (cần 1302 Thêm); đưa ảnh vào soát phiếu cân (cần 1501 Thêm; `vt_upload.source = CHAT`, ghi tên người chụp, ảnh trùng SHA-256 bị từ chối, phiếu vẫn phải soát duyệt).
- **Thông báo đẩy** (Web Push, `backend/internal/push`, `public/push-sw.js`): từng máy tự bật. Nội dung mã hóa đầu cuối tới máy nhận; mặc định chỉ hiện tên người / đội gửi, bật xem trước nội dung ở 1005, nút “Thông báo tin nhắn” (`CHAT_PUSH_TEXT`). Không đẩy khi app đang mở trên máy đó hoặc người đó vừa thao tác ở máy khác trong 1 phút. Đổi mật khẩu, khóa tài khoản, đăng xuất là máy cũ ngừng nhận. Cặp khóa tự tạo, nằm ở `sys_push_key`. Đăng ký gắn với **tên miền**: đổi link là mọi người phải bật lại. iPhone cần iOS 16.4+ và app đã thêm vào màn hình chính. Máy chủ cần ra được Internet.
- **Giao diện** (`frontend/src/features/chat`): một danh sách theo thời gian, lọc Tất cả / Chưa đọc / Chờ nhận / Đội / Cá nhân (Chờ nhận chỉ hiện với người có hộp thư đội). Màn 2101 dùng đầu trang trắng riêng trên điện thoại và trải kín màn hình trên máy tính. Tin cùng người cách nhau dưới 5 phút gom thành cụm, giờ hiện một lần. Các màn mở thêm (thông tin, chuyển tiếp, chọn thẻ, soạn tin) dùng chung `Full.tsx`.
- **Định dạng chữ**: `*chữ*` là in đậm, dòng bắt đầu bằng `- ` là gạch đầu dòng, số điện thoại bấm gọi được. Lưu nguyên chữ người dùng gõ, chỉ định dạng lúc hiện (`richText`), không nhận HTML.
- **Thông tin phòng**: ảnh và tệp đã gửi (`GET /chat/rooms/{id}/files`, chỉ người trong phòng), tìm trong phòng, tắt báo. **Chuyển tiếp** một lần tới tối đa 10 nơi.
- **Hạn lưu ảnh, tệp**: 1005 `CHAT_FILE_DAYS`, mặc định 0 = giữ mãi; từ 32 ngày trở lên thì mỗi giờ xóa hẳn tệp quá hạn, trừ tệp còn được dùng ở phiếu cân hoặc tin chuyển tiếp mới hơn.
- Tệp đính kèm ở mọi màn chỉ nhận tệp do chính người đó tải lên (`platform.OwnFile`), để không gắn số tệp bất kỳ rồi mở đọc trộm.
- **Gọi thoại, gọi video** (`frontend/src/features/call`, `backend/internal/chat/calls.go`, `backend/internal/rtc`): chỉ hai người, trong phòng `DM`; ai nhắn riêng được cho nhau thì gọi được. Tắt cả hệ thống ở 1005 `CHAT_CALL = 0`.
  - Tiếng và hình đi thẳng giữa hai máy bằng WebRTC (mã hóa), **không ghi lại**. Máy chủ chỉ chuyển lời bắt tay qua WebSocket sẵn có (`t = call`, `t = sig`) và `POST /chat/calls…`; mỗi lời có số thứ tự, máy mất mạng lấy bù ở `GET /chat/calls/now`.
  - Đổ chuông 45 giây ở mọi máy đang mở app, nghe ở một máy thì máy khác tắt. Máy đóng app nhận thông báo đẩy (trừ phòng đã tắt báo). Đang gọi thì người thứ ba nhận "đang bận".
  - Kết quả là một tin có `card.kind = CALL`, `sub` = `OK / MISSED / CANCEL / REJECT / BUSY / FAIL`, `rows.sec` = số giây. Không thu hồi, không chuyển tiếp được. Cuộc gọi nhỡ tính là tin chưa đọc.
  - Cuộc gọi đang diễn ra nằm trong bộ nhớ một tiến trình (như Hub). Khởi động lại máy chủ giữa chừng: hai bên vẫn nói tiếp được nhưng cuộc đó không có dòng ghi lại.
  - Cần HTTPS. STUN mặc định của Cloudflare (Cloudflare thấy địa chỉ IP của máy gọi, không thấy nội dung). **Phải có TURN** thì hai máy ở hai mạng chặn nối thẳng (thường gặp ở 4G) mới gọi được: xem README, mục Gọi thoại, gọi video.
  - Giới hạn của web trên iPhone: đóng app thì chỉ có thông báo, không đổ chuông liên tục như cuộc gọi điện thoại; không chọn được loa trong / loa ngoài; khóa màn hình hoặc sang app khác thì tiếng có thể ngắt.
  - Chưa làm: gọi cả đội.
- Chưa làm: thẻ phiếu tạm ứng (tạm ứng hiện là một dòng khấu trừ ở 1602, chưa có phiếu riêng).

---

*Hết tài liệu — mockup giao diện đi kèm: `HRM-Ops-mockup.html`.*
