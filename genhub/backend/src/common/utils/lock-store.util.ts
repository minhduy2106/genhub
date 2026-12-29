import { Prisma } from '@prisma/client';

// Giao dịch đổi tồn kho nhiều dòng của một cửa hàng phải gọi hàm này trước tiên để
// chạy lần lượt, nếu không bán hàng và nhập kho cùng sản phẩm sẽ deadlock.
// Không dùng FOR UPDATE: nó chặn cả khóa ngoại trỏ tới stores.
export function lockStore(client: Prisma.TransactionClient, storeId: string) {
  return client.$queryRaw`SELECT 1 FROM "stores" WHERE "id" = ${storeId} FOR NO KEY UPDATE`;
}
