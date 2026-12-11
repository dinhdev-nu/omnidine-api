---
name: omnidine-be-development
description: "Use for implementing, refactoring, debugging, reviewing, or documenting backend tasks in OmniDine-API-NestJS. Read the relevant OmniDine specifications before work and follow docs/06-BACKEND-STRUCTURE.md for file placement and coding rules. Not for FE-only tasks."
---

# Phát triển BE OmniDine

Áp dụng cho BE SaaS MVP. Thực hiện đúng phạm vi task: yêu cầu đọc, phân tích hoặc viết tài liệu không cho phép sửa code. Khi task gồm cả BE/FE, skill này hướng dẫn phần BE; thứ tự triển khai theo tài liệu 07.

Đường dẫn dưới đây tính từ thư mục chứa `SKILL.md`, không từ thư mục chạy lệnh. Repo BE ở `../../../`; bộ đặc tả hệ thống ở `../../../../docs/`. Nếu thiếu tài liệu, tìm lại trong workspace hoặc hỏi vị trí; không tự suy ra nghiệp vụ thay cho đặc tả.

## 1. Đọc và hiểu trước khi làm

1. Đọc [mục lục hệ thống](../../../../docs/README.md), xác định task thuộc feature, luồng và giai đoạn nào.
2. Tìm và đọc các mục liên quan theo bảng dưới, gồm nhánh lỗi và consumer chịu ảnh hưởng. Không cần đọc toàn bộ mọi tài liệu cho mỗi task, nhưng phải hiểu phần sẽ thay đổi trước khi sửa.
3. Với task nghiệp vụ, xác định actor, tenant/scope, điều kiện đầu vào, trạng thái trước/sau, dữ liệu đọc/ghi, quyền, lỗi và tiêu chí nghiệm thu. Với task hạ tầng, xác định module phụ thuộc, cấu hình và điều kiện chạy.
4. Đọc code, cấu hình, caller và test hiện tại của phần liên quan để đối chiếu. Code hiện tại mô tả cách đang chạy; bộ đặc tả mô tả thiết kế cần triển khai. Không lấy cấu trúc cũ làm chuẩn thay tài liệu 06.
5. Nếu phát hiện mâu thuẫn ảnh hưởng nghiệp vụ, dữ liệu hoặc API, nêu rõ điểm chưa thống nhất và đề xuất phương án để chốt. Không âm thầm thêm field, endpoint, quyền hoặc trạng thái. Tiếp tục phần độc lập đã rõ và đã được giao.

| Cần xác định | Tài liệu phải tra cứu |
| --- | --- |
| Mục tiêu, phạm vi hoặc tính năng có thuộc MVP không | [01 — PRD](../../../../docs/01-PRD.md) |
| Hành vi, quyền, trạng thái, điều kiện và ngoại lệ | [02 — SRS](../../../../docs/02-SRS.md) |
| DB/index, auth, transaction, CAS, idempotency hoặc hạ tầng | [03 — TDD](../../../../docs/03-TDD.md) |
| Request/response, validation, status, security và lỗi HTTP | [04 — API Specification](../../../../docs/04-API-SPECIFICATION.md) và operation/schema tương ứng trong [OpenAPI](../../../../docs/openapi.yaml) |
| Case cần kiểm và điều kiện hoàn tất | [05 — Test Plan & Acceptance](../../../../docs/05-TEST-PLAN-ACCEPTANCE.md) |
| Tạo, đặt, di chuyển, tách file; naming, dependency, quy tắc code | [06 — Cấu trúc BE](../../../../docs/06-BACKEND-STRUCTURE.md) |
| Thứ tự module, chuẩn bị môi trường và chuyển giai đoạn | [07 — Quy trình refactor](../../../../docs/07-REFACTOR-WORKFLOW.md) |

SRS là nguồn chuẩn về hành vi, TDD về thiết kế thực hiện, OpenAPI về hợp đồng HTTP, tài liệu 06 về tổ chức code; Test Plan kiểm chứng yêu cầu. Đọc TDD và tài liệu 06 trước khi tạo/di chuyển file BE. Khi thay đổi luồng nghiệp vụ, đọc cả SRS, thiết kế, API chịu ảnh hưởng và các case nghiệm thu liên quan.

## 2. Viết code theo cấu trúc và quy ước BE

- Theo cây và ràng buộc trong tài liệu 06: `src/config`, `src/infrastructure`, `src/modules/<feature>`. Chọn nơi đặt code theo trách nhiệm và feature sở hữu; chỉ tạo các file cần cho task, không dựng trước mọi file trong cây ví dụ.
- Controller xử lý HTTP và gọi service; DTO validate runtime; service điều phối use case; repository truy cập dữ liệu có scope; domain là hàm thuần; mapper chuyển dữ liệu theo contract, không I/O. Không đưa policy vào controller, schema hook hoặc interceptor.
- Mỗi schema/repository đăng ký một nơi; dùng persistence module và export đúng ranh giới tài liệu 06. Không đăng ký lại raw model, tạo vòng phụ thuộc, dùng `forwardRef()`, hoặc thêm `common/shared`, generic CRUD/base service để chia sẻ nghiệp vụ.
- Service sở hữu transaction; truyền cùng `ClientSession` cho mọi thao tác tham gia và chạy tuần tự trong transaction. Không đặt email, Redis, upload hoặc side effect ngoài Mongo trong callback có thể retry. Giữ đúng tenant, authorization, version/CAS, replay và snapshot theo luồng đã đặc tả.
- Dùng tên tiếng Anh, kebab-case cho file/thư mục, hậu tố theo trách nhiệm; tách file theo trách nhiệm kiểm thử được. Tuân thủ các quy tắc import/DI, TypeScript strict, error handling, logging và format ở tài liệu 06; không che lỗi bằng `any`, cast hoặc tắt rule.
- Giữ đúng field/enum/nullable của contract, phân biệt PATCH omitted với `null`, giữ `0` và `false`. Tiền/policy dùng nguồn chuẩn của feature; không tính lại receipt từ dữ liệu hiện hành. Không tự tạo collection, abstraction hoặc lớp phụ để phục vụ cách chia file.
- Refactor cả import, DI và consumer liên quan trong phạm vi task. Giữ các thay đổi không liên quan của người dùng. Khi task bao gồm sửa đặc tả, đồng bộ những tài liệu chịu ảnh hưởng; không ghi lịch sử thay đổi hoặc tạo file audit trong `docs`.

## 3. Kiểm tra và báo kết quả

1. Đọc `package.json` và cấu hình thực tế trước khi chọn lệnh. Tài liệu 06 nêu script đích; không khẳng định script đã tồn tại. Phân biệt lệnh chỉ kiểm với lệnh tự sửa như `lint --fix`.
2. Chạy các kiểm tra phù hợp và bắt buộc theo tài liệu 05–07: typecheck, lint/format, build và test liên quan khi có thay đổi code. Kiểm cả consumer, bootstrap/DI hoặc runtime asset nếu phần đó bị ảnh hưởng.
3. Kiểm tiền/policy bằng unit; kiểm HTTP/guard, CAS, transaction, Redis/queue bằng integration phù hợp. Transaction cần Mongo replica set; mock không chứng minh được rollback hoặc tranh chấp đồng thời. Dùng môi trường test riêng theo Test Plan.
4. Nếu thiếu script, dịch vụ hoặc cấu hình cần thiết, ghi đúng phần chưa chạy và nguyên nhân. Không bỏ guard, đổi contract hoặc làm test luôn pass để vượt kiểm tra.
5. Báo ngắn gọn hành vi/file đã thay đổi, kết quả kiểm tra và phần còn thiếu. Chỉ kết luận hoàn tất theo gate của giai đoạn hiện tại. Hoàn tất BE trước khi sang FE theo tài liệu 07; task chỉ BE không tự mở rộng sang FE.

## 4. Quy ước Git

- Đặt tên nhánh theo `<loại>/<tên-nhánh>`; chọn loại theo công việc như `feat`, `fix`, `refactor`, `chore`, `docs`, `test`. Phần tên dùng tiếng Anh, chữ thường và kebab-case, ví dụ `chore/b0-b1-environment` hoặc `refactor/backend-foundation`.
- Không chèn tiền tố hoặc nhãn `codex` vào tên nhánh, commit message, PR title hay description. Các nội dung này chỉ mô tả công việc và thay đổi của dự án.
