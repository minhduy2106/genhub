import {
  Injectable,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { InventoryQueryDto } from './dto/inventory-query.dto';
import { lockStore } from '../../common/utils/lock-store.util';
import { Prisma } from '@prisma/client';

// Sản phẩm chuyển sang bán theo size vẫn giữ dòng kho cũ (đã về 0) cho lịch sử,
// dòng này không bán được nên không hiện và không báo sắp hết hàng.
export const SELLABLE_STOCK: Prisma.InventoryWhereInput = {
  product: { deletedAt: null },
  NOT: { variantId: null, quantity: 0, product: { hasVariants: true } },
};

@Injectable()
export class InventoryService {
  constructor(private prisma: PrismaService) {}

  async findAll(storeId: string, query: InventoryQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const match = {
      contains: query.search,
      mode: 'insensitive' as const,
    };
    const where: Prisma.InventoryWhereInput = {
      storeId,
      ...SELLABLE_STOCK,
      ...(query.search && {
        OR: [
          { product: { name: match } },
          { product: { sku: match } },
          { product: { barcode: match } },
          { variant: { name: match } },
          { variant: { sku: match } },
          { variant: { barcode: match } },
        ],
      }),
    };
    const [data, total] = await Promise.all([
      this.prisma.inventory.findMany({
        where,
        include: { product: true, variant: true },
        skip: (page - 1) * limit,
        take: limit,
        // id giữ thứ tự cố định giữa các trang khi số lượng bằng nhau
        orderBy: [{ quantity: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.inventory.count({ where }),
    ]);
    return paginate(data, total, page, limit);
  }

  async lowStock(storeId: string) {
    return this.getLowStockItems(storeId);
  }

  async getLowStockItems(storeId: string) {
    const items = await this.prisma.inventory.findMany({
      where: { storeId, ...SELLABLE_STOCK },
      include: {
        product: true,
        variant: true,
      },
    });
    return items.filter((item) => item.quantity <= item.lowStockAlert);
  }

  async purchase(
    storeId: string,
    userId: string,
    items: {
      productId: string;
      variantId?: string;
      quantity: number;
      unitCost: number;
    }[],
    supplierId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockStore(tx, storeId);
      if (supplierId) {
        const supplier = await tx.supplier.findFirst({
          where: { id: supplierId, storeId, deletedAt: null },
        });
        if (!supplier) {
          throw new BadRequestException('Nhà cung cấp không tồn tại');
        }
      }

      for (const item of items) {
        const inv = await tx.inventory.findFirst({
          where: {
            storeId,
            productId: item.productId,
            variantId: item.variantId ?? null,
            product: { deletedAt: null },
          },
          include: { product: true },
        });
        if (!inv) throw new BadRequestException('Không tìm thấy tồn kho');
        // Tồn không gắn phân loại thì màn hình bán hàng không bán được
        if (inv.product.hasVariants && !item.variantId) {
          throw new BadRequestException(
            `Vui lòng chọn phân loại của "${inv.product.name}"`,
          );
        }

        const updated = await tx.inventory.update({
          where: { id: inv.id },
          data: {
            quantity: { increment: item.quantity },
            version: { increment: 1 },
          },
        });

        await tx.inventoryTransaction.create({
          data: {
            storeId,
            inventoryId: inv.id,
            productId: item.productId,
            variantId: item.variantId,
            type: 'purchase',
            quantityChange: item.quantity,
            quantityBefore: updated.quantity - item.quantity,
            quantityAfter: updated.quantity,
            unitCost: item.unitCost,
            referenceType: supplierId ? 'supplier' : undefined,
            referenceId: supplierId,
            performedBy: userId,
          },
        });
      }
      return { message: 'Nhập hàng thành công' };
    });
  }

  async adjustment(
    storeId: string,
    userId: string,
    productId: string,
    variantId: string | undefined,
    newQuantity: number,
    expectedQuantity: number,
    notes?: string,
  ) {
    if (newQuantity < 0) {
      throw new BadRequestException('Số lượng tồn kho không thể âm');
    }

    return this.prisma.$transaction(async (tx) => {
      await lockStore(tx, storeId);
      const inv = await tx.inventory.findFirst({
        where: { storeId, productId, variantId: variantId ?? null },
      });
      if (!inv) throw new BadRequestException('Không tìm thấy tồn kho');

      const change = newQuantity - expectedQuantity;
      const type = change >= 0 ? 'adjustment_in' : 'adjustment_out';

      const updated = await tx.inventory.updateMany({
        where: { id: inv.id, quantity: expectedQuantity },
        data: { quantity: newQuantity, version: { increment: 1 } },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Tồn kho đã thay đổi từ lúc bạn mở form, vui lòng tải lại và kiểm đếm lại',
        );
      }

      await tx.inventoryTransaction.create({
        data: {
          storeId,
          inventoryId: inv.id,
          productId,
          variantId,
          type,
          quantityChange: change,
          quantityBefore: expectedQuantity,
          quantityAfter: newQuantity,
          notes,
          performedBy: userId,
        },
      });
      return { message: 'Điều chỉnh tồn kho thành công' };
    });
  }

  async transactions(storeId: string, query: PaginationDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [data, total] = await Promise.all([
      this.prisma.inventoryTransaction.findMany({
        where: { storeId },
        include: {
          product: true,
          variant: true,
          performer: { select: { fullName: true } },
        },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.inventoryTransaction.count({ where: { storeId } }),
    ]);
    return paginate(data, total, page, limit);
  }
}
