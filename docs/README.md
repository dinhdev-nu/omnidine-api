# Phát triển OmniDine API

[Giới thiệu và khởi chạy](../README.md) · [OpenAPI](../src/infrastructure/http/openapi.yaml) · [Biến môi trường](../.env.example)

Chạy lệnh tại thư mục gốc repo. Dùng Node.js 22.20.0, pnpm 10.10.0 và Docker Compose với Linux containers.

## Chạy lần đầu

Dùng Node.js 22.20.0, pnpm 10.10.0 và Docker Desktop ở chế độ Linux containers. Chạy các lệnh từ thư mục gốc BE.

```powershell
pnpm install --frozen-lockfile
pnpm env:setup
pnpm env:up
pnpm env:init
pnpm start:dev
```

- `env:setup` tạo hai file riêng tại gốc BE từ `.env.example`, mỗi file có bộ khóa JWT và OTP ngẫu nhiên riêng. Git chỉ lưu file mẫu. Chạy lại chỉ tạo file còn thiếu, giữ nguyên khóa và cấu hình có sẵn.
- `.env` dùng để chạy API local. `.env.test` dành cho integration, E2E và đo tải. Nếu chuyển từ bản cũ, hãy sao lưu và kiểm tra `.env` đang có trước khi chạy. Nếu file cũ không còn phù hợp, chuyển nó ra khỏi thư mục BE rồi chạy lại `pnpm env:setup`.
- `env:up` bật MongoDB, Redis và Mailpit của demo. Chạy `env:init` một lần với volume mới để khởi tạo replica set và index cho chín collection. Lệnh có thể chạy lại. Dùng `pnpm env:check` để kiểm tra kết nối.
- API và worker email cùng chạy bằng Node trên máy. Email gửi vào Mailpit, upload mặc định tắt. Dữ liệu mẫu là tùy chọn.

## Chạy hằng ngày

```powershell
pnpm env:up
pnpm start:dev
```

`start:dev` tự tải lại khi sửa code. Có thể dùng `pnpm env:start` để chạy một lần, hoặc `pnpm build` rồi `pnpm start:prod` để chạy bản JavaScript trong `dist`. Chỉ chạy một API trên cổng 3000. Dừng chế độ watch trước khi build.

- [Swagger UI](http://localhost:3000/api-docs) và [OpenAPI JSON](http://localhost:3000/api-docs-json).
- [Health](http://localhost:3000/health) kiểm tra API. [Readiness](http://localhost:3000/health/ready) kiểm tra Mongo PRIMARY và Redis, trả 503 nếu chưa sẵn sàng.
- Dừng API bằng Ctrl+C, sau đó chạy `pnpm env:stop` để dừng container demo và giữ volume. Trên Windows, nếu pnpm trả mã 1 sau Ctrl+C, kiểm tra log có `application.stopped` và không có lỗi timeout.

| Dependency | Demo | Test |
| --- | --- | --- |
| Mongo replica set | `127.0.0.1:27117`, `omnidine-demo`, DB `omnidine_demo` | `127.0.0.1:27118`, `omnidine-test`, DB `omnidine_test` |
| Redis riêng | `127.0.0.1:16379`, DB 0 | `127.0.0.1:16380`, DB 0 |
| SMTP Mailpit | `127.0.0.1:11025` | `127.0.0.1:11026` |
| Inbox UI | `http://127.0.0.1:18025` | `http://127.0.0.1:18026` |

Compose chỉ bind loopback, dùng project `omnidine-local` và volume riêng. Init replica set là idempotent, không force/reconfigure cấu hình khác. URI dùng `directConnection=true` để API trên host kết nối replica set trong Compose. Redis/BullMQ demo và test dùng instance riêng.

## Dữ liệu mẫu (tùy chọn)

Có thể bỏ qua seed để đăng ký Owner mới và lấy OTP từ Mailpit. Để tạo bộ mẫu, chạy `pnpm env:seed` một lần sau `env:init` khi API demo đã dừng. Lệnh cần hai mật khẩu local khác nhau, mỗi mật khẩu 8–64 ký tự và tối đa 72 byte UTF-8. Nếu đã đặt `OMNIDINE_ADMIN_PASSWORD` và `OMNIDINE_SEED_PASSWORD` trong `.env`, chỉ cần chạy lệnh seed. Có thể nhập tạm bằng PowerShell như dưới đây. Biến của shell được ưu tiên.

```powershell
try {
  $env:OMNIDINE_ADMIN_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Mật khẩu Admin' -AsSecureString)).Password
  $env:OMNIDINE_SEED_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Mật khẩu nhóm demo' -AsSecureString)).Password
  pnpm env:seed
} finally {
  Remove-Item Env:OMNIDINE_ADMIN_PASSWORD, Env:OMNIDINE_SEED_PASSWORD -ErrorAction SilentlyContinue
}
```

| Email mặc định | Quyền và trạng thái | Biến thay email trong `.env` |
| --- | --- | --- |
| `admin@omnidine.test` | Admin nền tảng, dùng mật khẩu riêng | — |
| `owner-a@omnidine.test` | Sở hữu A1 và A2 | `OMNIDINE_SEED_OWNER_A_EMAIL` |
| `owner-b@omnidine.test` | Sở hữu B1 | `OMNIDINE_SEED_OWNER_B_EMAIL` |
| `staff@omnidine.test` | Làm việc tại A1, có lời mời đang chờ từ B1 | `OMNIDINE_SEED_STAFF_A_EMAIL` |
| `staff-b@omnidine.test` | Làm việc tại B1, đã từ chối lời mời từ A1 | `OMNIDINE_SEED_STAFF_B_EMAIL` |
| `staff-extra@omnidine.test` | Làm việc tại A1, đã ngừng làm ở B1 | — |
| `pending@omnidine.test`, `locked@omnidine.test` | Chưa xác minh và bị khóa, lần lượt | — |

Muốn dùng email riêng, đặt các biến tương ứng trước khi seed. Email phải khác nhau sau khi bỏ khoảng trắng hai đầu và chuyển thành chữ thường. Lệnh seed không gửi thư. Giữ `EMAIL_TRANSPORT=inbox` để OTP khi dùng API chỉ đến Mailpit. `pnpm env:seed --test` dùng DB test và email mẫu mặc định. Không đưa thông tin cá nhân hoặc mật khẩu vào Git.

Bộ mẫu gồm 8 tài khoản, 3 nhà hàng, 6 bản ghi nhân viên, 12 danh mục, 48 món, 26 bàn có QR, 78 đơn và 67 thanh toán kèm biên nhận.

- **A1** có doanh thu 30 ngày tính đến ngày seed theo giờ Việt Nam, gồm tiền mặt, chuyển khoản, giảm giá theo số tiền và phần trăm. T1/T2 rảnh, T3 chờ xác nhận đơn QR, T4–T6 có món đang chế biến, sẵn sàng và đã phục vụ. Hai đơn mang đi món X và Y chưa thanh toán. Thuế và phí bằng 0.
- **A2** có thực đơn nhỏ và chưa có đơn để kiểm tra màn hình trống.
- **B1** có thực đơn, nhân viên và lịch sử riêng, thuế 8% và phí phục vụ 5%.

Seed ghi trong một transaction và dừng khi trùng dữ liệu. Nếu chỉ cần Admin, dùng `pnpm env:admin` với biến `OMNIDINE_ADMIN_PASSWORD`. Seed có thể dùng lại Admin này khi trạng thái, quyền và mật khẩu khớp. Cả hai lệnh đều không nâng quyền hay đổi mật khẩu tài khoản đã có.

## Kiểm tra BE

Các lệnh dưới đây chạy được ngay sau khi cài dependency, kể cả khi chưa tạo file env. `pnpm test` chạy unit test.

```powershell
pnpm lint:check
pnpm format:check
pnpm typecheck
pnpm test:unit
pnpm build
pnpm verify:build
pnpm validate:openapi
```

Để chạy các bộ test có dùng dịch vụ, tạo file bằng `pnpm env:setup` nếu chưa có. `env:test:up` chỉ bật bộ test và tự khởi tạo replica set cùng index. Jest nạp `.env.test` trước khi khởi tạo ứng dụng. Chạy tuần tự, không cần mở API riêng.

```powershell
try {
  pnpm env:test:up
  if ($LASTEXITCODE -ne 0) { throw 'Không khởi tạo được môi trường test' }
  pnpm test:integration
  if ($LASTEXITCODE -ne 0) { throw 'Integration thất bại' }
  pnpm test:e2e
  if ($LASTEXITCODE -ne 0) { throw 'E2E thất bại' }
} finally {
  pnpm env:test:stop
}
```

Dùng `pnpm env:check --test` để kiểm tra kết nối bộ test. Khi muốn đo tải riêng, chạy `pnpm env:test:up`, `pnpm test:performance` rồi `pnpm env:test:stop` khi máy rảnh. Bộ đo mô phỏng 10 phiên đồng thời trong 6 vòng, đo p95 đọc, ghi và checkout với ngưỡng 1, 2 và 3 giây.

## Quản lý dữ liệu local

`env:check`, `env:init`, `env:indexes`, `env:seed`, `env:admin` và `env:reset` mặc định dùng `.env`. Thêm `--test` khi chủ động thao tác với `.env.test`. Script kiểm tra tên DB, host, cổng và replica set trước khi ghi. `pnpm env:indexes` chỉ tạo index theo schema và giữ dữ liệu đã có.

**Reset xóa dữ liệu MongoDB và Redis DB 0 của môi trường đã chọn.** Dừng API và worker của môi trường đó trước khi reset, giữ container đang chạy. Script kiểm tra cả hai instance và bắt buộc xác nhận đúng tên database. Ví dụ cho bộ test khi cần làm sạch dữ liệu:

```powershell
pnpm env:reset --test --confirm omnidine_test
pnpm env:indexes --test
```

Với demo, chỉ chạy `pnpm env:reset --confirm omnidine_demo` nếu có thể bỏ toàn bộ dữ liệu demo. Chạy lại `pnpm env:indexes` trước khi seed. Để dừng mà giữ dữ liệu, dùng `pnpm env:stop` hoặc `pnpm env:test:stop`.

## Kiến trúc ứng dụng

API và worker gửi email chạy trong cùng một tiến trình Node.js. Docker Compose cung cấp MongoDB, Redis và Mailpit khi phát triển trên máy.

- [Mô-đun nghiệp vụ](../src/modules)
- [Giao dịch thanh toán](../src/modules/payments/checkout.service.ts)
- [Worker email](../src/modules/auth/notifications/auth-notification.processor.ts)
- [Quy trình CI](../.github/workflows/ci.yml)

Khách gửi đơn qua `POST /public/orders`. Sau khi nhân viên nhận đơn, các thao tác tiếp theo dùng tiền tố `/restaurants/{restaurantId}`.

| Thao tác | Phương thức và đường dẫn |
| --- | --- |
| Xác nhận | `PATCH /orders/{orderId}/status` |
| Thu tiền | `POST /orders/{orderId}/payments` |
| Xem thực thu | `GET /reports` |

## Khung BE và hợp đồng tích hợp

`src/config` chứa cấu hình có kiểu và validation khi bootstrap. `src/infrastructure` chứa HTTP/Swagger, logging JSON stdout có redaction, Mongo, Redis, BullMQ, throttle, email, storage và health; hạ tầng không import feature. Helper tiền/policy thuần thuộc `src/modules/orders/domain`; producer/processor/template email thuộc `src/modules/auth/notifications`.

`typecheck` kiểm toàn ứng dụng, tests và scripts với TypeScript strict. Lint/format kiểm toàn bộ `src`, `test` và `scripts`; không có ngoại lệ cho module cũ.

Swagger nạp `src/infrastructure/http/openapi.yaml`. `validate:openapi` đối chiếu từng byte với `../docs/openapi.yaml` khi có bộ tài liệu. `verify:build` kiểm entry point và bản đóng gói YAML cùng hai template email trong `dist`. Các API nghiệp vụ từ chối body ở GET và các DELETE không khai báo body. DELETE hủy dòng món vẫn cần version và lý do.

JSON tối đa 1 MiB; multipart tối đa 6 MiB, mỗi file tối đa 5 MiB; field/part bị giới hạn theo input của route. JSON quá sâu bị từ chối trước khi transform. Timeout HTTP 10 giây có thể xảy ra sau khi lệnh ghi đã gửi xuống DB; caller phải đối soát theo contract. Redis/queue tự kết nối lại khi dependency phục hồi; startup và lệnh gọi vẫn có deadline hữu hạn. Shutdown hooks đóng HTTP, worker/queue, Redis, Mongo và email; `SHUTDOWN_TIMEOUT_MS` mặc định 10000. `TRUST_PROXY=false` mặc định; chỉ khai báo IP/CIDR proxy tin cậy khi triển khai qua proxy.

CI Ubuntu chạy frozen install, kiểm tra tĩnh, unit, build/OpenAPI, integration, hành trình HTTP và seed/reset trên dependency riêng. Đo tải chạy local.

## Users và Auth

Auth dùng email và mật khẩu: đăng ký `/auths/register` → lấy OTP trong inbox → `/auths/verify-otp` → `/auths/login`. Đăng ký/xác minh không cấp phiên. Đăng nhập trả access token trong JSON và refresh token trong cookie HttpOnly; `remember_me=false` giữ phiên 24 giờ, `true` giữ 7 ngày. Refresh xoay token trên cùng phiên, giữ nguyên hạn tuyệt đối. Access token tối đa 15 phút; `JWT_ACCESS_TTL` có thể rút ngắn thời gian này. Mỗi request có xác thực đều kiểm tra lại User và Session trong DB.

Login, refresh và logout phải gửi JSON, `Origin` thuộc `CORS_ORIGIN` và `X-Requested-With: OmniDine`. Refresh/logout gửi body `{}`. Cookie host-only dùng Path=`PUBLIC_AUTH_PREFIX` (mặc định `/auths`; đặt `/api/auths` khi proxy công khai tiền tố `/api`), SameSite=Lax mặc định, Secure bắt buộc ở production. Ví dụ gọi bằng PowerShell:

```powershell
$headers = @{ Origin = 'http://localhost:4028'; 'X-Requested-With' = 'OmniDine' }
$loginBody = @{ email = 'owner@example.com'; password = 'Your password'; remember_me = $false } | ConvertTo-Json
$login = Invoke-RestMethod 'http://localhost:3000/auths/login' -Method Post -ContentType 'application/json' -Headers $headers -Body $loginBody -SessionVariable authSession
Invoke-RestMethod 'http://localhost:3000/users/me' -Headers @{ Authorization = "Bearer $($login.data.access_token)" }
Invoke-RestMethod 'http://localhost:3000/auths/refresh-token' -Method Post -ContentType 'application/json' -Headers $headers -Body '{}' -WebSession $authSession
```

`GET/PATCH /users/me` chỉ đọc/sửa profile hiện tại; PATCH cho phép `full_name` và `phone`, với `phone=null` để xóa. Đổi mật khẩu cần access token và mật khẩu cũ; khôi phục dùng `/auths/forgot-password` → `/auths/reset-password/verify-otp` → `/auths/reset-password`. OTP hết hạn sau 5 phút, tối đa 5 lần thử, gửi lại sau 60 giây. Reset session/grant sống 15 phút; grant chỉ dùng một lần. Đổi/reset mật khẩu thu hồi tất cả phiên. Nếu reset trả `503 RECOVERY_RESTART`, bắt đầu lại recovery; refresh lỗi giữ nguyên cookie, riêng `409 REFRESH_CONFLICT` cần đối soát với yêu cầu refresh đang chạy.

Schema/index User và Session được khởi tạo trước khi ứng dụng nhận request. Bộ integration Auth chạy HTTP thật với Mongo replica set, Redis/Lua, BullMQ và email inbox; kiểm thêm refresh race, password CAS, account lock và transaction rollback.

## Restaurants, Staff và tenant access

User active/verified tạo nhiều nhà hàng; Owner lấy từ session. `/restaurants` là danh sách sở hữu, có filter `archived=exclude|only|all`; `/users/me/restaurants` hợp nhất ownership và membership active đã chấp nhận, phân trang và không trùng. Admin không có quyền tenant nếu thiếu ownership/membership thật.

PATCH nhà hàng ghi hồ sơ, giờ hiển thị và rates nguyên tử; `null` chỉ xóa field nullable, field không gửi giữ nguyên. Publish và nhận đơn là hai action độc lập; bật cần catalog bán hợp lệ, không bắt buộc bàn hoặc giờ mở cửa. Archive giữ lịch sử/slug, tắt hai cờ, chỉ thực hiện khi không còn Order pending/confirmed; transaction ghi revision chung với việc tạo Order để chặn race.

Owner mời tài khoản đã verified qua `/restaurants/{restaurantId}/staff`. Người nhận xem `/users/me/invitations` rồi accept/decline với `expected_version`; pending chưa có quyền vận hành. Withdraw/deactivate/reactivate dùng version Membership, chỉ reactivate khi đã có consent; tên hiển thị lấy từ hồ sơ User hiện hành. Invite/accept/reactivate tranh chấp với archive qua cùng revision Restaurant.

Quota ghi private chạy sau auth/tenant access, tách theo actor, nhà hàng và operation; `THROTTLE_PRIVATE_MUTATION_TTL=60000` và `THROTTLE_PRIVATE_MUTATION_LIMIT=120` là mặc định có thể cấu hình. HTTP integration kiểm isolation, consent/version, no-op, archive/open Order, rollback và race trên Mongo replica set thật.

## Menu và Tables

Owner quản lý category, món và bàn theo tenant. Staff đọc menu/bàn và đổi availability qua endpoint riêng; chỉ Owner đọc món đã archive. Xóa category bị chặn khi còn món chưa archive; tạo/chuyển món và xóa category dùng transaction để giữ tham chiếu hợp lệ. Archive món giữ lịch sử, còn availability chỉ đổi khả năng bán hiện tại.

Bàn có số duy nhất trong nhà hàng và QR UUID v4 duy nhất. PATCH chỉ sửa thông tin bàn; toggle nhận giá trị `is_active` đích và chỉ chạy khi bàn rảnh, không có active Order. Đổi QR yêu cầu `expected_qr_code`, dùng CAS và giữ nguyên Order đang mở. API active-order đọc bàn và Order cùng snapshot, kiểm đúng nhà hàng, bàn và trạng thái trước khi trả đầy đủ Order.

Ba API public cung cấp hồ sơ nhà hàng, menu và ngữ cảnh quét QR. Nhà hàng chưa publish hoặc đã archive trả 404; đóng nhận đơn hoặc bị suspended vẫn hiển thị dữ liệu cùng lý do không nhận đơn. Menu public chỉ gồm category active và món chưa archive, giữ món unavailable để hiển thị. Response dùng whitelist và không công khai owner, active Order hoặc thông tin khách. Policy nhận đơn dùng chung phân biệt POS với QR.

## Orders

`POST /restaurants/{restaurantId}/orders` tạo POS confirmed/unpaid; dine-in gắn bàn active/rảnh, takeaway không gửi `table_id`. `POST /public/orders` dùng QR hiện hành để tạo yêu cầu dine-in pending. Server lấy actor, giá món, tên món và rates; mỗi dòng có ID riêng và snapshot. Claim bàn và insert Order nằm trong cùng transaction, có revision Restaurant để tranh chấp với archive.

Giữ nguyên `request_id` UUID v4 và payload khi retry tạo đơn. Request mới trả 201; cùng key/actor/payload trả 200 với `idempotent=true`. POS replay trả Order hiện hành sau khi kiểm quyền hiện tại. QR replay dùng hash binding cũ và chỉ trả acknowledgment tạo ban đầu, kể cả sau rotate, hủy đơn hoặc bàn có lượt mới. Đổi payload hoặc actor trên cùng key trả conflict. Mất response hoặc lỗi đọc đối soát cần giữ ý định cũ; không tự sinh key mới.

Đọc/list Order theo tenant, với filter ngày theo Asia/Ho_Chi_Minh; Owner vẫn đọc lịch sử nhà hàng đã archive. Confirm, thêm/sửa/progress/hủy món, hủy Order và discount nhận `expected_version`. Mutation có ghi tăng version đúng một lần; edit no-op hợp lệ không ghi, stale no-op vẫn conflict. Item chỉ tiến một bước pending → preparing → ready → served trên Order confirmed/unpaid. Staff hủy item pending hoặc reject QR pending; Owner có thêm quyền hủy item preparing/ready và Order confirmed chưa served. Discount chỉ Owner, dùng none/fixed/percent với lý do.

Tiền tính bằng helper Orders duy nhất từ snapshot. Dòng thêm mới lấy giá hiện hành và giữ tax/service rates của Order; giảm quantity hoặc hủy món làm discount cũ không hợp lệ sẽ rollback, không tự clamp/xóa discount. Hủy cả Order giữ items/totals và release đúng `active_order_id` trong transaction; sai pointer trả conflict và giữ toàn bộ dữ liệu. Đóng nhận đơn, ẩn menu hoặc suspend không cản xử lý phần đã nhận; suspend và catalog không còn bán chặn tăng khối lượng.

## Payments

<details>
<summary><strong>Ví dụ thu tiền mặt cho đơn 119.000 ₫</strong></summary>

Đơn đã xác nhận, mọi món đã phục vụ. Giả sử phiên bản hiện tại là `7` và khách đưa vừa đủ. POS gửi nội dung sau tới endpoint thanh toán.

```json
{
  "method": "cash",
  "expected_version": 7,
  "expected_total": 119000,
  "cash_tendered": 119000,
  "idempotency_key": "41d08af3-87ce-43ed-b260-dfa3cefc62ab"
}
```

Lấy phiên bản và tổng tiền từ đơn thực tế. Mỗi lần thu độc lập dùng UUID v4 mới. Nếu mất phản hồi, gửi lại đúng nội dung và khóa ban đầu để đối soát giao dịch.

</details>


Owner và Staff đã chấp nhận lời mời thu tiền qua `POST /restaurants/{restaurantId}/orders/{orderId}/payments`. Order phải confirmed/unpaid, tổng dương và mọi món chưa hủy đã served. Gửi `idempotency_key` UUID v4, `expected_version`, `expected_total` và đúng nhánh: cash dùng `cash_tendered`; banking_transfer dùng `reference_number` và `confirmed_received=true`. Chuyển khoản là xác nhận thủ công. Server kiểm lại tiền từ snapshot Order và tính tiền thừa.

Insert Payment completed cùng receipt, chuyển Order sang completed/paid và trả đúng bàn dine-in chạy trong một transaction. Takeaway không thao tác bàn. Unique index chặn thu trùng Order. Receipt lưu bất biến thông tin nhà hàng/người thu tại thời điểm checkout, snapshot bàn/món của Order và toàn bộ số tiền. MongoDB lưu các ID trong receipt bằng `ObjectId`. Mapper chuyển các ID thành chuỗi khi trả HTTP. Hai API `GET /restaurants/{restaurantId}/payments` và `GET /restaurants/{restaurantId}/payments/{paymentId}` trả Payment kèm receipt. Lịch sử lọc ngày theo `processed_at` tại Asia/Ho_Chi_Minh.

Checkout mới trả 201; retry cùng key/actor/payload trả 200 với `idempotent=true`. Giữ key khi mất response hoặc gặp `503 RESULT_UNKNOWN` để đối soát. Replay kiểm quyền hiện tại và luôn trả `table=null`, tránh tác động lượt bàn mới. Owner vẫn đọc/replay lịch sử nhà hàng đã archive; Staff không còn quyền tại nhà hàng archived. Đóng nhận đơn, ẩn nhà hàng hoặc suspend không cản thu Order đã phục vụ. Integration kiểm tiền, quyền, strict DTO, snapshot, rollback, các tranh chấp key/Order, callback retry và phục hồi sau commit.

## POS, Reports, Admin và Media

`GET /restaurants/{slug}/pos/init` dành cho Owner hoặc Staff active đã chấp nhận lời mời, tại nhà hàng chưa archive. API trả role/capabilities, receiving, category active, món chưa archive trong category active và bàn active; giữ món unavailable để hiển thị, không cắt ngầm danh sách. Publication không chặn POS; đóng nhận đơn/suspend vẫn đọc được init cùng lý do không nhận đơn.

`GET /restaurants/{restaurantId}/reports?from=YYYY-MM-DD&to=YYYY-MM-DD` chỉ dành cho Owner, kể cả khi nhà hàng đã archive. Hai ngày đều bắt buộc, bao gồm hai đầu và tối đa 31 ngày theo Asia/Ho_Chi_Minh. Đặt `from=to` để lấy một ngày. `days` tăng dần, đủ cả ngày rỗng với sáu chỉ tiêu bằng 0. Hai phép tổng hợp cho cả kỳ trong cùng snapshot Mongo dùng Payment completed theo `processed_at`, discount của Order đã thu và Order hủy theo `cancelled_at`. Đơn chưa thu và replay không tăng doanh thu. Tổng tiền vượt safe integer bị từ chối.

`GET /restaurants/{restaurantId}/orders` hỗ trợ `cancelled_date=YYYY-MM-DD` theo ngày hủy. `date` vẫn lọc theo ngày tạo. Khi truyền cả hai, đơn phải thỏa cả hai điều kiện.

`POST /public/orders` mặc định cho phép 120 lượt mỗi IP trong 60 giây, kể cả yêu cầu gửi lại. Điều chỉnh bằng `THROTTLE_PUBLIC_ORDER_LIMIT` và `THROTTLE_PUBLIC_ORDER_TTL` (mili giây). Giới hạn IP toàn hệ thống vẫn áp dụng. Khi gặp 429, chờ theo `Retry-After` trước khi gửi lại với cùng `request_id`.

Mỗi tiến trình BE xếp lượt tạo đơn QR theo từng nhà hàng trước khi mở giao dịch để giảm xung đột trên phiên bản nhà hàng. Nếu đã chờ quá nửa thời hạn HTTP, BE đối soát đơn đã ghi trước khi trả 503. Mã bàn, thực đơn và giá được kiểm tra lại trong giao dịch. MongoDB vẫn kiểm soát tranh chấp giữa các tiến trình và với POS. Khi tăng số tiến trình, cần đo lại tải thực tế trên cùng nhà hàng.

Admin dùng `/admin/users`, `/admin/restaurants` để đọc metadata có paging/filter. PATCH `/admin/users/{userId}/status` nhận `action=lock|unlock` và reason: lock cùng revoke toàn bộ session trong một transaction; unlock đưa về active nếu đã verify, nếu chưa thì pending. Cấm target chính mình hoặc Admin khác. PATCH `/admin/restaurants/{restaurantId}/status` nhận `status=active|suspended` và reason; ghi audit, giữ nguyên cờ Owner và ownership. Suspend chặn đơn mới/tăng khối lượng, vẫn cho nhân sự hợp lệ hoàn tất phần đã nhận.

Hai POST `/restaurants/{restaurantId}/image` và `/restaurants/{restaurantId}/menu/items/{itemId}/image` chỉ Owner, nhận một multipart field `file`, không query hoặc field phụ. JPEG/PNG/WebP phải khớp chữ ký bytes và MIME, file tối đa 5 MiB/body tối đa 6 MiB. Upload tắt trả 503; bật upload cần Cloudinary thật theo cấu hình. Ảnh mới được upload trước, rồi gắn URL/public ID bằng transaction và CAS trên ảnh cũ; public ID chỉ lưu nội bộ. Chỉ cleanup ảnh được thay sau commit; lỗi DB đã rollback cleanup ảnh vừa upload. Nếu kết quả commit chưa rõ thì giữ ảnh mới, log correlation để đối soát và trả `503 RESULT_UNKNOWN`; đọc lại resource để kiểm ảnh hiện hành. Lỗi cleanup không đảo kết quả đã ghi.

## Tài liệu trong workspace

Khi làm việc trong workspace đầy đủ, thư mục `docs/` nằm cạnh hai repo. Bộ tài liệu này được lưu riêng. Các tệp liên quan gồm

- SRS — nghiệp vụ và quyền (`02-SRS.md`)
- TDD — dữ liệu, giao dịch và kỹ thuật (`03-TDD.md`)
- API Specification (`04-API-SPECIFICATION.md`) và OpenAPI (`openapi.yaml`)
- Cấu trúc mã nguồn BE (`06-BACKEND-STRUCTURE.md`)
- Quy trình refactor BE rồi FE (`07-REFACTOR-WORKFLOW.md`)
- Test Plan & Acceptance (`05-TEST-PLAN-ACCEPTANCE.md`)

## Tài nguyên

Video ghi trên máy với dữ liệu mẫu. Biểu tượng công nghệ lấy từ [Simple Icons](https://simpleicons.org/).
