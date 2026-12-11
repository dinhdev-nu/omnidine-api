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

B1 chưa seed schema nghiệp vụ đích; schema/index/fixture tăng dần cùng feature từ B2. Demo HTTPS chọn `EMAIL_TRANSPORT=sendgrid` và sender/key thật; upload chỉ yêu cầu credential khi `UPLOAD_ENABLED=true`. Các mode đó dùng cấu hình triển khai riêng, ngoài lệnh local demo/test.

## Khung BE và kiểm tra — B2

`src/config` chứa cấu hình có kiểu và validation khi bootstrap. `src/infrastructure` chứa HTTP/Swagger, logging JSON stdout có redaction, Mongo, Redis, BullMQ, throttle, email, storage và health; hạ tầng không import feature. Helper tiền/policy thuần thuộc `src/modules/orders/domain`; producer/processor/template email thuộc `src/modules/auth/notifications`.

`typecheck` biên dịch toàn ứng dụng theo cấu hình hiện tại, kiểm strict riêng phần khung đã chuyển bằng `tsconfig.foundation.json`, và kiểm scripts. Lint/format chỉ kiểm phần khung cùng tests/scripts; module legacy được chuyển sang strict theo từng đợt. B2 chưa nghiệm thu toàn bộ API nghiệp vụ.

Swagger nạp `src/infrastructure/http/openapi.yaml`, đồng bộ byte với `../docs/openapi.yaml` khi có bộ tài liệu. YAML và template email được đóng gói thành runtime assets khi build. Contract mô tả API đích; route nghiệp vụ còn chuyển tiếp cho tới B9.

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

Schema/index User và Session được khởi tạo trước khi ứng dụng nhận request. Bộ integration Auth chạy HTTP thật với Mongo replica set, Redis/Lua, BullMQ và email inbox; kiểm thêm refresh race, password CAS, account lock và transaction rollback. Các module nghiệp vụ còn lại tiếp tục theo B4–B8.
