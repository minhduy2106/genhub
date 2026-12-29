# Việc giao cho Codex: GenHub POS

GenHub là app bán hàng (POS) cho cửa hàng mẹ và bé, sắp dùng thử thật ở một cửa hàng,
sau đó là 4 cửa hàng. Thu ngân dùng điện thoại, máy tính bảng và PC.

- Backend: NestJS 11, Prisma 7, PostgreSQL 16, Redis, trong `genhub/backend`.
- Frontend: Next.js 16, React 19, zustand, trong `genhub/frontend`. Đọc `frontend/AGENTS.md`
  trước khi viết code: bản Next.js này khác với các bản cũ.
- Chữ trên màn hình và thông báo lỗi của API viết bằng tiếng Việt có dấu.

## Trước khi bắt đầu

**Toàn bộ thay đổi hiện tại chưa commit** (hơn 60 file, nhánh `security/deploy-hardening`).
Vì vậy:

- Làm ngay trong thư mục này. Worktree mới hoặc bản cloud không có phần code chưa commit.
- Không chạy `git checkout`, `git restore`, `git reset`, `git stash`, `git clean`. Không đổi
  nhánh, không commit, không push. Repo trên GitHub đang để công khai.
- Không sửa `docker-compose.yml`, các `Dockerfile`, `entrypoint.sh`, các `.env.example`,
  `README.md` và `deploy/`: người khác đang sửa.
- Không đọc hoặc in file `.env` thật. Không kết nối tới server nào.
- Không chạy `npm run lint` ở backend (nó tự sửa mọi file). Chạy prettier và eslint trên
  đúng những file đã sửa.
- Docker trên máy này có container và volume của chủ máy: `genhub-*-1`,
  `genhub_postgres_data`, `genhub_backend_uploads`. Không khởi động, sửa hay xóa chúng.
  Không chạy compose với tên project `genhub`. Container thử đặt tên `genhub-codex-*`, xong thì xóa.

Cách sửa: thay đổi nhỏ nhất mà giải quyết trọn vẹn, theo kiểu code xung quanh, không thêm
thư viện, không refactor ngoài phạm vi.

## Quy tắc đã chốt, không được làm hỏng

1. Mọi giao dịch đổi tồn kho gọi `lockStore(tx, storeId)` đầu tiên
   (`backend/src/common/utils/lock-store.util.ts`). Thiếu nó thì bán hàng và nhập kho cùng
   sản phẩm sẽ khóa chết nhau.
2. Mọi thay đổi tồn kho ghi một dòng `inventoryTransaction` với số trước và số sau đúng.
3. `POST /orders/pos` gửi lại cùng `clientRequestId` trả về đơn cũ, không tạo đơn thứ hai.
   Đơn đó đã hủy thì trả 409. Giá gửi lên khác giá trên server thì trả 409.
4. Chỉ chủ cửa hàng được: sửa số tồn kho, giảm giá, hủy đơn đã hoàn thành, khóa nhân viên.
5. Mọi truy vấn lọc theo `storeId` của người đăng nhập. Mọi body có DTO thật, trường lạ trả 400.
6. Tiền là số nguyên VND. Payment lưu số tiền khách đưa, chưa trừ tiền thối.
7. Backend chạy với `TZ=Asia/Ho_Chi_Minh`; "hôm nay" là ngày theo giờ Việt Nam.

## Kiểm tra bắt buộc sau mỗi việc

```bash
docker run -d --name genhub-codex-pg -e POSTGRES_USER=genhub -e POSTGRES_PASSWORD=test -e POSTGRES_DB=genhub -p 127.0.0.1:35450:5432 postgres:16-alpine
docker run -d --name genhub-codex-redis -p 127.0.0.1:36395:6379 redis:7-alpine

cd genhub/backend
export DATABASE_URL=postgresql://genhub:test@127.0.0.1:35450/genhub
export TEST_DATABASE_URL=$DATABASE_URL REDIS_URL=redis://127.0.0.1:36395
npx prisma migrate deploy
npx tsc --noEmit -p tsconfig.json
npx jest                       # hiện đạt 28/28

cd ../frontend && npx tsc --noEmit && npx eslint src

docker rm -f genhub-codex-pg genhub-codex-redis
```

`tsc` ở frontend có thể báo một lỗi cũ trong `.next/types` về trang `test-image` đã xóa; bỏ qua.
Logic mới về tiền, kho hoặc quyền phải có ít nhất một test. Test dùng database thật nằm ở
`backend/src/modules/orders/orders.spec.ts`, có thể theo mẫu đó.

---

## Việc giao ngay, làm theo thứ tự

### Việc 1. Sửa các lỗi nhỏ ở backend

| Lỗi | Kết quả cần có |
|---|---|
| Chuyển khoản hoặc quẹt thẻ nhiều hơn tổng đơn vẫn được nhận, không ai biết khách trả dư | Tổng tiền không phải tiền mặt lớn hơn tổng đơn thì trả 400, có thông báo rõ. Tiền mặt vẫn được đưa dư để thối |
| `name: {"set":"x"}` được lưu thành chữ `[object Object]` (do `enableImplicitConversion`) | Trường kiểu chuỗi nhận object hoặc mảng thì trả 400, ở mọi DTO |
| `payments: [[]]` và `items: [[]]` gây lỗi 500 | Trả 400 |
| Đơn chờ khóa quá 5 giây trả 500 "Lỗi hệ thống" (Prisma báo hết thời gian giao dịch) | Trả 503 với thông báo bận, thử lại. POS coi 5xx là "chưa rõ đã lưu" nên nút gửi lại vẫn đúng |
| `GET /reports/revenue?from=2026-12-29&to=2026-12-29` trả 0 | Ngày không kèm giờ được hiểu là trọn ngày theo giờ Việt Nam |
| Doanh thu của sản phẩm bán chạy không trừ giảm giá của cả đơn | Phân bổ giảm giá theo tỷ lệ từng dòng; tổng các dòng bằng `totalAmount` của đơn |
| Hủy đơn cũ của sản phẩm sau này mới chia size: hàng về dòng kho không có size, không bán được | Vẫn hủy được, nhưng API báo tên sản phẩm cần chuyển kho và trang Đơn hàng hiện cảnh báo đó cho chủ |

File chính: `backend/src/modules/orders`, `backend/src/modules/reports`, `backend/src/common`,
`backend/src/main.ts`, `frontend/src/app/(store)/orders/page.tsx`.

### Việc 2. Màn hình nhập hàng

Hiện hàng về thì chủ phải sửa tay từng số tồn kho. API `POST /inventory/purchase` đã có,
chưa có màn hình.

- Chỉ chủ thấy và dùng được, như quyền `inventory:purchase` hiện tại.
- Tìm hoặc quét mã vạch để thêm dòng, kể cả mã vạch của từng size. Quét lại cùng mã thì tăng
  số lượng. Mỗi dòng có số lượng và giá nhập. Chọn nhà cung cấp là tùy chọn.
- Sản phẩm có size bắt buộc chọn size.
- Gửi lại phiếu do mất mạng không được cộng kho hai lần. Gợi ý: thêm cột `clientRequestId`
  cho phép null và index `(storeId, clientRequestId)` vào `inventory_transactions`; sau
  `lockStore`, nếu cửa hàng đã có mã đó thì trả về thành công mà không cộng nữa.
- Không tự đổi giá vốn của sản phẩm.
- Migration chạy được trên database trống và database đã có dữ liệu; `prisma migrate diff`
  không báo lệch.
- Dùng được ở màn hình 390x664: nút lưu luôn thấy, không bị thanh menu dưới che.

Test: gửi cùng một phiếu 10 lần song song, kho chỉ cộng một lần; nhân viên gọi API bị 403.

### Việc 3. Nhập sản phẩm từ file CSV

Cửa hàng có nhiều mặt hàng, nhập tay từng món rất lâu.

- File CSV UTF-8 lưu từ Excel, không thêm thư viện. Nhận cả dấu phẩy và dấu chấm phẩy (Excel
  tiếng Việt dùng `;`), có hoặc không có BOM, ô nằm trong dấu nháy kép.
- Có nút tải file mẫu. Cột: tên, SKU, mã vạch, danh mục, giá bán, giá vốn, tồn kho, size.
  Nhiều dòng cùng tên, khác size, là một sản phẩm có nhiều size.
- Xem trước và báo lỗi từng dòng trước khi lưu. Giá trống, giá có chữ hoặc giá có dấu ngăn
  cách không rõ không bao giờ được lưu thành 0 hay số sai.
- Mỗi địa chỉ chỉ được 300 yêu cầu mỗi phút, nên cần một API nhận cả danh sách, tối đa 1.000
  dòng, trả kết quả từng sản phẩm. Dòng lỗi không làm hỏng dòng đúng.
- Nhập lại cùng file không tạo sản phẩm trùng: SKU hoặc mã vạch đã có thì báo "đã có" và bỏ qua.
  Sản phẩm không có cả hai thì so theo tên trong cửa hàng.
- Chỉ người có quyền `products:create`. Tồn kho ban đầu phải ghi lịch sử kho như
  `ProductsService.create` đang làm.

Test: file 500 dòng có 3 dòng lỗi; nhập lại đúng file đó lần hai.

---

## Chưa làm, chờ chủ quyết

- **Màn hình ca làm.** API ở `backend/src/modules/shifts` còn hai lỗi phải sửa trước: bấm đúp
  mở ra hai ca, và hoàn tiền đơn của ca trước làm ca hiện tại báo thiếu tiền. Cần chốt: thu ngân
  có tự mở và đóng ca của mình không, và tiền hoàn lấy từ két của ai.
- **Hạn sử dụng và lô hàng** cho sữa, thực phẩm.
- **Hóa đơn điện tử.** Hỏi kế toán trước khi làm.

## Báo cáo khi xong mỗi việc

Dưới 200 chữ: đã đổi gì theo từng file, lệnh kiểm tra đã chạy và kết quả thật, phần chưa làm
hoặc chưa thử, và rủi ro khi dùng thật.
