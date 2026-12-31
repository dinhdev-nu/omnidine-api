<p align="right">
  <strong>Tiếng Việt</strong> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src="assets/readme/banner.png" width="1000" alt="OmniDine API kết nối đơn hàng từ QR và POS với thanh toán và báo cáo doanh thu.">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/wordmark-dark.png">
    <img src="assets/readme/wordmark.png" width="202" alt="OmniDine">
  </picture>
</p>

<h1 align="center">OmniDine API</h1>

<p align="center">
  Backend cho OmniDine — nền tảng quản lý và vận hành nhiều nhà hàng.<br>
  Xử lý đơn hàng, thanh toán, phân quyền và báo cáo doanh thu theo từng nhà hàng.
</p>

<p align="center">
  <a href="#start">Chạy thử</a> ·
  <a href="src/infrastructure/http/openapi.yaml">OpenAPI</a> ·
  <a href="https://github.com/dinhdev-nu/omnidine-web-v2">OmniDine Web</a> ·
  <a href="docs/README.md">Hướng dẫn phát triển</a>
</p>

<p align="center">
  <img src="assets/readme/badges/nestjs.svg" alt="NestJS 11.1.5">
  <img src="assets/readme/badges/mongodb.svg" alt="MongoDB 8.0.17">
  <img src="assets/readme/badges/redis.svg" alt="Redis 7.4.7">
  <a href="https://github.com/dinhdev-nu/omnidine-api/actions/workflows/ci.yml"><img src="assets/readme/badges/ci.svg" alt="CI · GitHub Actions"></a>
  <a href="https://github.com/dinhdev-nu/omnidine-api/releases/tag/v3.0.0"><img src="assets/readme/badges/release.svg" alt="OmniDine API v3.0.0"></a>
</p>

<a name="demo"></a>

## <img src="assets/readme/sections/demo.gif" width="64" height="64" align="absmiddle" alt=""> Demo API

<p align="center">
  <a href="assets/readme/omnidine-api-demo.mp4"><img src="assets/readme/demo.png" width="760" alt="Xem video thao tác trên OmniDine API"></a>
</p>

**22 giây trên Swagger UI.** Kiểm tra kết nối MongoDB và Redis, sau đó lấy thực đơn của quán mẫu `demo-a1`. Cả hai yêu cầu đều trả về HTTP 200.

<a name="architecture"></a>

## <img src="assets/readme/sections/architecture.gif" width="64" height="64" align="absmiddle" alt=""> Kiến trúc hệ thống

OmniDine API dùng kiến trúc **Modular Monolith**, với các mô-đun nghiệp vụ chạy chung trong một ứng dụng NestJS.

<p align="center">
  <img src="assets/readme/architecture.png" width="1000" alt="OmniDine Web gọi OmniDine API. MongoDB lưu dữ liệu, Redis hỗ trợ giới hạn tần suất và hàng đợi email.">
</p>

<details>
<summary><strong>Cách hệ thống xử lý đơn</strong></summary>

- **Nhận đơn.** Khách quét mã QR tại bàn hoặc nhân viên tạo đơn trên POS. API kiểm tra nhà hàng, tình trạng bàn, món đang bán và giá hiện tại.
- **Phục vụ.** Nhân viên xác nhận yêu cầu, thêm món và cập nhật tiến độ từng món. API kiểm tra quyền của nhân viên tại đúng nhà hàng.
- **Thu tiền.** Sau khi phục vụ đủ món, nhân viên thu tiền mặt hoặc xác nhận chuyển khoản. API ghi nhận thanh toán, lưu biên nhận, hoàn tất đơn và chuyển bàn về trạng thái trống trong cùng một giao dịch MongoDB.
- **Đối soát.** Chủ quán xem thực thu theo từng ngày, tách tiền mặt và chuyển khoản. Mỗi báo cáo bao gồm tối đa 31 ngày của một nhà hàng.

</details>

<a name="start"></a>

## <img src="assets/readme/sections/start.gif" width="64" height="64" align="absmiddle" alt=""> Chạy thử trên máy

Dùng Node.js **22.20.0**, pnpm **10.10.0** và Docker Compose với Linux containers. Mở PowerShell và chạy lần lượt các lệnh sau.

```powershell
git clone https://github.com/dinhdev-nu/omnidine-api.git OmniDine-API-NestJS
cd OmniDine-API-NestJS
pnpm install --frozen-lockfile
pnpm env:setup
pnpm env:up
pnpm env:init
pnpm start:dev
```

Mở [Swagger UI](http://localhost:3000/api-docs) để thử API. Email xác minh được chuyển vào Mailpit tại `http://127.0.0.1:18025`. Tải ảnh qua Cloudinary mặc định tắt.

Ở các lần chạy sau, chỉ cần `pnpm env:up` và `pnpm start:dev`. Dùng `pnpm env:stop` để dừng dịch vụ và giữ dữ liệu.

<a name="api"></a>

## <img src="assets/readme/sections/api.gif" width="64" height="64" align="absmiddle" alt=""> Thử yêu cầu đầu tiên

Mở terminal thứ hai. Hai lệnh này chạy được khi cơ sở dữ liệu còn trống.

```powershell
$api = 'http://localhost:3000'
(Invoke-RestMethod "$api/health/ready").status
(Invoke-RestMethod "$api/api-docs-json").info.version
```

Với bản v3.0.0, kết quả mong đợi là `ok` và `3.0.0`. Nếu nhận HTTP 503, chạy `pnpm env:check` tại thư mục gốc repo.

<details>
<summary><strong>Lấy thực đơn như trong video</strong></summary>

Sau khi nạp dữ liệu mẫu theo hướng dẫn phát triển, khởi động lại API và chạy lệnh sau.

```powershell
Invoke-RestMethod 'http://localhost:3000/public/restaurants/demo-a1/menu'
```

Có thể thay `demo-a1` bằng slug của một nhà hàng đã công khai thực đơn.

</details>

<a name="tests"></a>

## <img src="assets/readme/sections/tests.gif" width="64" height="64" align="absmiddle" alt=""> Kiểm thử

```powershell
pnpm test:unit
pnpm build
pnpm verify:build
pnpm validate:openapi
```

CI kiểm tra thêm định dạng, kiểu dữ liệu, khả năng tích hợp và các luồng HTTP. Bộ kiểm thử dùng MongoDB, Redis và Mailpit riêng.
