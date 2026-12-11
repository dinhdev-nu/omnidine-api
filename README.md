## Môi trường local/demo/test — B1

Đặc tả MVP và cấu trúc đích nằm trong [bộ tài liệu hệ thống](../docs/README.md).

Dùng Node.js 22.20.0, pnpm 10.10.0 và Docker Desktop chạy Linux containers. Cài theo lockfile; local không cần SendGrid/Cloudinary. Giữ nguyên `.env` đang có. `env:setup` tạo hai profile với secret ngẫu nhiên ngoài repository và từ chối ghi đè file đã tồn tại.

```powershell
pnpm install --frozen-lockfile
$localEnvDir = Join-Path $env:USERPROFILE '.codex/environments/omnidine'
pnpm env:setup --output-dir $localEnvDir
pnpm env:up
pnpm env:init --profile demo --env-file "$localEnvDir/demo.env"
pnpm env:init --profile test --env-file "$localEnvDir/test.env"
pnpm env:indexes --profile demo --env-file "$localEnvDir/demo.env"
pnpm env:indexes --profile test --env-file "$localEnvDir/test.env"
pnpm env:check --profile demo --env-file "$localEnvDir/demo.env"
pnpm env:check --profile test --env-file "$localEnvDir/test.env"
pnpm env:start --profile demo --env-file "$localEnvDir/demo.env"
```

API demo: `http://localhost:3000`, Swagger `/api-docs`, liveness `/health`, readiness `/health/ready`. Hai probe trả JSON raw `{status,timestamp}`; readiness kiểm Mongo replica set writable và Redis trong một giây, lỗi trả 503. Lệnh local bắt buộc inbox email và tắt upload, chọn env file tường minh và không fallback `.env`. Log, cache kiểm thử và upload local nằm trong Codex ngoài repository.

| Dependency | Demo | Test |
| --- | --- | --- |
| Mongo replica set | `127.0.0.1:27117`, `omnidine-demo`, DB `omnidine_demo` | `127.0.0.1:27118`, `omnidine-test`, DB `omnidine_test` |
| Redis riêng | `127.0.0.1:16379`, DB 0 | `127.0.0.1:16380`, DB 0 |
| SMTP Mailpit | `127.0.0.1:11025` | `127.0.0.1:11026` |
| Inbox UI | `http://127.0.0.1:18025` | `http://127.0.0.1:18026` |

Compose chỉ bind loopback, dùng project `omnidine-local` và volume riêng. Init replica set là idempotent, không force/reconfigure cấu hình khác. URI dùng `directConnection=true` để API trên host kết nối replica set trong Compose. Redis/BullMQ demo và test dùng instance riêng.

```powershell
pnpm typecheck
pnpm lint:check
pnpm format:check
pnpm test:unit
pnpm build
pnpm validate:openapi
pnpm test:integration --profile test --env-file "$localEnvDir/test.env"
pnpm test:e2e --profile test --env-file "$localEnvDir/test.env"
```

Jest mặc định chỉ chạy `test/unit`. Integration kiểm HTTP, Mongo transaction, Redis/Lua, tự kết nối lại Redis/queue và SMTP trên dependency test thật; E2E dựng toàn ứng dụng, kiểm probes/auth boundary, body cap, CORS khi parser lỗi, dependency failure/recovery, queue đến inbox và đóng kết nối. Mỗi bài dọn đúng dữ liệu riêng. Test nghiệp vụ theo hợp đồng MVP được bổ sung cùng từng module B3–B8.

Reset chỉ dùng sau khi dừng API/worker của profile đó. Script xác thực đúng DB/replica set và Redis instance trước khi xóa DB + Redis DB 0; từ chối production, remote và target khác. Không có lệnh xóa volume hoặc reset `.env` cũ.

```powershell
pnpm env:reset --profile test --env-file "$localEnvDir/test.env" --confirm omnidine_test
# Chỉ khi thật sự cần xóa dữ liệu demo:
pnpm env:reset --profile demo --env-file "$localEnvDir/demo.env" --confirm omnidine_demo
pnpm env:stop
```

Schema/index/fixture tăng dần cùng feature. `env:indexes` xác thực đúng DB/replica set demo/test, tạo index của các feature đã triển khai và gỡ đúng index unique `employee_code` của Staff cũ khi định nghĩa khớp. Với Tables, script thay index QR sparse và index số bàn partial cũ bằng unique index theo schema mới, sau khi kiểm tra định nghĩa và dữ liệu; dữ liệu không phù hợp sẽ dừng migration. Với Payments, script giữ hai unique index số thanh toán/idempotency còn đúng, tạo unique theo Order completed và index lịch sử theo `processed_at`, rồi gỡ đúng năm index tra cứu cũ khi định nghĩa khớp. Script không xóa dữ liệu. Chạy sau `env:init` và trước khi khởi động API trên DB đã từng chạy BE cũ. Demo HTTPS chọn `EMAIL_TRANSPORT=sendgrid` và sender/key thật; upload chỉ yêu cầu credential khi `UPLOAD_ENABLED=true`. Các mode đó dùng cấu hình triển khai riêng, ngoài lệnh local demo/test.

## Khung BE và kiểm tra — B2

`src/config` chứa cấu hình có kiểu và validation khi bootstrap. `src/infrastructure` chứa HTTP/Swagger, logging JSON stdout có redaction, Mongo, Redis, BullMQ, throttle, email, storage và health; hạ tầng không import feature. Helper tiền/policy thuần thuộc `src/modules/orders/domain`; producer/processor/template email thuộc `src/modules/auth/notifications`.

`typecheck` kiểm toàn ứng dụng, tests và scripts với TypeScript strict. Lint/format kiểm toàn bộ `src`, `test` và `scripts`; không có ngoại lệ cho module cũ.

Swagger nạp `src/infrastructure/http/openapi.yaml`, đồng bộ byte với `../docs/openapi.yaml` khi có bộ tài liệu. YAML và template email được đóng gói thành runtime assets khi build. Các feature BE B3–B8 đã được đăng ký; module BE cũ chưa refactor đã được gỡ. Seed hoàn chỉnh và nghiệm thu toàn BE tiếp tục ở B9.

JSON tối đa 1 MiB; multipart tối đa 6 MiB, mỗi file tối đa 5 MiB; field/part bị giới hạn theo input của route. JSON quá sâu bị từ chối trước khi transform. Timeout HTTP 10 giây có thể xảy ra sau khi lệnh ghi đã gửi xuống DB; caller phải đối soát theo contract. Redis/queue tự kết nối lại khi dependency phục hồi; startup và lệnh gọi vẫn có deadline hữu hạn. Shutdown hooks đóng HTTP, worker/queue, Redis, Mongo và email; `SHUTDOWN_TIMEOUT_MS` mặc định 10000. `TRUST_PROXY=false` mặc định; chỉ khai báo IP/CIDR proxy tin cậy khi triển khai qua proxy.

CI trong `.github/workflows/ci.yml` chạy frozen install, kiểm tra tĩnh, unit, build/OpenAPI rồi integration/E2E bằng dependency riêng. Log/cache/coverage ở Codex ngoài checkout; build thông thường tạo `dist`, không commit.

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

## Restaurants, Staff và tenant access — B4

User active/verified tạo nhiều nhà hàng; Owner lấy từ session. `/restaurants` là danh sách sở hữu, có filter `archived=exclude|only|all`; `/users/me/restaurants` hợp nhất ownership và membership active đã chấp nhận, phân trang và không trùng. Admin không có quyền tenant nếu thiếu ownership/membership thật.

PATCH nhà hàng ghi hồ sơ, giờ hiển thị và rates nguyên tử; `null` chỉ xóa field nullable, field không gửi giữ nguyên. Publish và nhận đơn là hai action độc lập; bật cần catalog bán hợp lệ, không bắt buộc bàn hoặc giờ mở cửa. Archive giữ lịch sử/slug, tắt hai cờ, chỉ thực hiện khi không còn Order pending/confirmed; transaction ghi revision chung với việc tạo Order để chặn race.

Owner mời tài khoản đã verified qua `/restaurants/{restaurantId}/staff`. Người nhận xem `/users/me/invitations` rồi accept/decline với `expected_version`; pending chưa có quyền vận hành. Withdraw/deactivate/reactivate dùng version Membership, chỉ reactivate khi đã có consent; tên hiển thị lấy từ hồ sơ User hiện hành. Invite/accept/reactivate tranh chấp với archive qua cùng revision Restaurant.

Quota ghi private chạy sau auth/tenant access, tách theo actor, nhà hàng và operation; `THROTTLE_PRIVATE_MUTATION_TTL=60000` và `THROTTLE_PRIVATE_MUTATION_LIMIT=120` là mặc định có thể cấu hình. HTTP integration kiểm isolation, consent/version, no-op, archive/open Order, rollback và race trên Mongo replica set thật.

## Menu và Tables — B5

Owner quản lý category, món và bàn theo tenant. Staff đọc menu/bàn và đổi availability qua endpoint riêng; chỉ Owner đọc món đã archive. Xóa category bị chặn khi còn món chưa archive; tạo/chuyển món và xóa category dùng transaction để giữ tham chiếu hợp lệ. Archive món giữ lịch sử, còn availability chỉ đổi khả năng bán hiện tại.

Bàn có số duy nhất trong nhà hàng và QR UUID v4 duy nhất. PATCH chỉ sửa thông tin bàn; toggle nhận giá trị `is_active` đích và chỉ chạy khi bàn rảnh, không có active Order. Đổi QR yêu cầu `expected_qr_code`, dùng CAS và giữ nguyên Order đang mở. API active-order đọc bàn và Order cùng snapshot, kiểm đúng nhà hàng, bàn và trạng thái trước khi trả đầy đủ Order.

Ba API public cung cấp hồ sơ nhà hàng, menu và ngữ cảnh quét QR. Nhà hàng chưa publish hoặc đã archive trả 404; đóng nhận đơn hoặc bị suspended vẫn hiển thị dữ liệu cùng lý do không nhận đơn. Menu public chỉ gồm category active và món chưa archive, giữ món unavailable để hiển thị. Response dùng whitelist và không công khai owner, active Order hoặc thông tin khách. Policy nhận đơn dùng chung phân biệt POS với QR.

## Orders — B6

`POST /restaurants/{restaurantId}/orders` tạo POS confirmed/unpaid; dine-in gắn bàn active/rảnh, takeaway không gửi `table_id`. `POST /public/orders` dùng QR hiện hành để tạo yêu cầu dine-in pending. Server lấy actor, giá món, tên món và rates; mỗi dòng có ID riêng và snapshot. Claim bàn và insert Order nằm trong cùng transaction, có revision Restaurant để tranh chấp với archive.

Giữ nguyên `request_id` UUID v4 và payload khi retry tạo đơn. Request mới trả 201; cùng key/actor/payload trả 200 với `idempotent=true`. POS replay trả Order hiện hành sau khi kiểm quyền hiện tại. QR replay dùng hash binding cũ và chỉ trả acknowledgment tạo ban đầu, kể cả sau rotate, hủy đơn hoặc bàn có lượt mới. Đổi payload hoặc actor trên cùng key trả conflict. Mất response hoặc lỗi đọc đối soát cần giữ ý định cũ; không tự sinh key mới.

Đọc/list Order theo tenant, với filter ngày theo Asia/Ho_Chi_Minh; Owner vẫn đọc lịch sử nhà hàng đã archive. Confirm, thêm/sửa/progress/hủy món, hủy Order và discount nhận `expected_version`. Mutation có ghi tăng version đúng một lần; edit no-op hợp lệ không ghi, stale no-op vẫn conflict. Item chỉ tiến một bước pending → preparing → ready → served trên Order confirmed/unpaid. Staff hủy item pending hoặc reject QR pending; Owner có thêm quyền hủy item preparing/ready và Order confirmed chưa served. Discount chỉ Owner, dùng none/fixed/percent với lý do.

Tiền tính bằng helper Orders duy nhất từ snapshot. Dòng thêm mới lấy giá hiện hành và giữ tax/service rates của Order; giảm quantity hoặc hủy món làm discount cũ không hợp lệ sẽ rollback, không tự clamp/xóa discount. Hủy cả Order giữ items/totals và release đúng `active_order_id` trong transaction; sai pointer trả conflict và giữ toàn bộ dữ liệu. Đóng nhận đơn, ẩn menu hoặc suspend không cản xử lý phần đã nhận; suspend và catalog không còn bán chặn tăng khối lượng.

## Payments — B7

Owner và Staff đã chấp nhận lời mời thu tiền qua `POST /restaurants/{restaurantId}/orders/{orderId}/payments`. Order phải confirmed/unpaid, tổng dương và mọi món chưa hủy đã served. Gửi `idempotency_key` UUID v4, `expected_version`, `expected_total` và đúng nhánh: cash dùng `cash_tendered`; banking_transfer dùng `reference_number` và `confirmed_received=true`. Chuyển khoản là xác nhận thủ công. Server kiểm lại tiền từ snapshot Order và tính tiền thừa.

Insert Payment completed cùng receipt, chuyển Order sang completed/paid và trả đúng bàn dine-in chạy trong một transaction. Takeaway không thao tác bàn. Unique index chặn thu trùng Order. Receipt lưu bất biến thông tin nhà hàng/người thu tại thời điểm checkout, snapshot bàn/món của Order và toàn bộ số tiền; không dựng lại từ hồ sơ/menu hiện tại. Hai API `GET /restaurants/{restaurantId}/payments` và `GET /restaurants/{restaurantId}/payments/{paymentId}` trả Payment kèm receipt. Lịch sử lọc ngày theo `processed_at` tại Asia/Ho_Chi_Minh.

Checkout mới trả 201; retry cùng key/actor/payload trả 200 với `idempotent=true`. Giữ key khi mất response hoặc gặp `503 RESULT_UNKNOWN` để đối soát. Replay kiểm quyền hiện tại và luôn trả `table=null`, tránh tác động lượt bàn mới. Owner vẫn đọc/replay lịch sử nhà hàng đã archive; Staff không còn quyền tại nhà hàng archived. Đóng nhận đơn, ẩn nhà hàng hoặc suspend không cản thu Order đã phục vụ. Integration kiểm tiền, quyền, strict DTO, snapshot, rollback, các tranh chấp key/Order, callback retry và phục hồi sau commit.

## POS, Reports, Admin và Media — B8

`GET /restaurants/{slug}/pos/init` dành cho Owner hoặc Staff active đã chấp nhận lời mời, tại nhà hàng chưa archive. API trả role/capabilities, receiving, category active, món chưa archive trong category active và bàn active; giữ món unavailable để hiển thị, không cắt ngầm danh sách. Publication không chặn POS; đóng nhận đơn/suspend vẫn đọc được init cùng lý do không nhận đơn.

`GET /restaurants/{restaurantId}/reports/daily?date=YYYY-MM-DD` chỉ Owner, kể cả nhà hàng đã archive. Sáu chỉ tiêu dùng completed Payment theo `processed_at`, discount của Order đã thu và Order hủy theo `cancelled_at`, trong cùng snapshot Mongo. Ngày tính theo Asia/Ho_Chi_Minh, thời điểm lưu UTC; ngày rỗng trả 0, không cộng đơn chưa thu hoặc replay. Tổng tiền vượt safe integer bị từ chối thay vì trả số đã mất độ chính xác.

Admin dùng `/admin/users`, `/admin/restaurants` để đọc metadata có paging/filter. PATCH `/admin/users/{userId}/status` nhận `action=lock|unlock` và reason: lock cùng revoke toàn bộ session trong một transaction; unlock đưa về active nếu đã verify, nếu chưa thì pending. Cấm target chính mình hoặc Admin khác. PATCH `/admin/restaurants/{restaurantId}/status` nhận `status=active|suspended` và reason; ghi audit, giữ nguyên cờ Owner và ownership. Suspend chặn đơn mới/tăng khối lượng, vẫn cho nhân sự hợp lệ hoàn tất phần đã nhận.

Hai POST `/restaurants/{restaurantId}/image` và `/restaurants/{restaurantId}/menu/items/{itemId}/image` chỉ Owner, nhận một multipart field `file`, không query hoặc field phụ. JPEG/PNG/WebP phải khớp chữ ký bytes và MIME, file tối đa 5 MiB/body tối đa 6 MiB. Upload tắt trả 503; bật upload cần Cloudinary thật theo cấu hình. Ảnh mới được upload trước, rồi gắn URL/public ID bằng transaction và CAS trên ảnh cũ; public ID chỉ lưu nội bộ. Chỉ cleanup ảnh được thay sau commit; lỗi DB đã rollback cleanup ảnh vừa upload. Nếu kết quả commit chưa rõ thì giữ ảnh mới, log correlation để đối soát và trả `503 RESULT_UNKNOWN`; đọc lại resource để kiểm ảnh hiện hành. Lỗi cleanup không đảo kết quả đã ghi.
