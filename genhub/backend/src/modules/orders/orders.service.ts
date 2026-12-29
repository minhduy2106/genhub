import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreatePosOrderDto } from './dto/create-pos-order.dto';
import { paginate } from '../../common/dto/pagination.dto';
import { OrderQueryDto } from './dto/order-query.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { generateOrderCode } from '../../common/utils/generate-code.util';
import { lockStore } from '../../common/utils/lock-store.util';
import { Prisma } from '@prisma/client';

function toSafeAmount(value: number | null | undefined) {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new BadRequestException('Giá trị giảm giá không hợp lệ');
  }
  return amount;
}

function toPosOrderResult(
  order: {
    id: string;
    code: string;
    status: string;
    totalAmount: Prisma.Decimal;
  },
  payments: { method: string; amount: Prisma.Decimal | number }[],
) {
  const totalAmount = Number(order.totalAmount);
  const sum = (list: typeof payments) =>
    list.reduce((total, payment) => total + Number(payment.amount), 0);
  const cashPaid = sum(payments.filter((p) => p.method === 'cash'));
  const nonCashPaid = sum(payments) - cashPaid;
  const cashRequired = Math.max(0, totalAmount - nonCashPaid);

  return {
    order: {
      id: order.id,
      code: order.code,
      totalAmount,
      status: order.status,
    },
    changeAmount: Math.max(0, cashPaid - cashRequired),
  };
}

@Injectable()
export class OrdersService {
  constructor(private prisma: PrismaService) {}

  async findAll(storeId: string, query: OrderQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.OrderWhereInput = {
      storeId,
      deletedAt: null,
      ...(query.status && { status: query.status }),
    };
    const [data, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: { customer: true, items: true, payments: true },
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.count({ where }),
    ]);
    return paginate(data, total, page, limit);
  }

  async findOne(id: string, storeId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, storeId, deletedAt: null },
      include: {
        customer: true,
        items: { include: { product: true, variant: true } },
        payments: true,
        createdBy: { select: { fullName: true } },
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');
    return order;
  }

  /** POS Order: 1 transaction - tạo đơn + trừ kho + thanh toán */
  async createPosOrder(user: JwtPayload, dto: CreatePosOrderDto) {
    const { storeId, sub: userId } = user;
    const hasDiscount =
      !!dto.discountAmount || dto.items.some((item) => !!item.discountAmount);
    if (hasDiscount && user.role !== 'owner') {
      throw new ForbiddenException('Chỉ chủ cửa hàng được giảm giá');
    }

    return this.prisma.$transaction(async (tx) => {
      await lockStore(tx, storeId);
      if (dto.clientRequestId) {
        const existing = await tx.order.findFirst({
          where: { storeId, clientRequestId: dto.clientRequestId },
          include: { payments: true },
        });
        // Gửi lại đơn đã hủy mà báo thành công thì khách cầm hàng về không có đơn
        if (existing?.status === 'cancelled') {
          throw new ConflictException(
            `Đơn ${existing.code} đã bị hủy, vui lòng kiểm tra giỏ hàng rồi tạo đơn mới`,
          );
        }
        if (existing) return toPosOrderResult(existing, existing.payments);
      }

      // 0. Auto-create customer nếu không có customerId nhưng có customerName/customerPhone
      let resolvedCustomerId = dto.customerId ?? null;
      if (resolvedCustomerId) {
        const customer = await tx.customer.findFirst({
          where: { id: resolvedCustomerId, storeId, deletedAt: null },
        });
        if (!customer) {
          throw new BadRequestException('Khách hàng không tồn tại');
        }
      }

      if (!resolvedCustomerId && dto.customerName && dto.customerPhone) {
        const existing = await tx.customer.findFirst({
          where: { storeId, phone: dto.customerPhone },
        });
        if (existing) {
          // Khách đã xóa vẫn giữ số điện thoại (unique) nên phải khôi phục
          if (existing.deletedAt) {
            await tx.customer.update({
              where: { id: existing.id },
              data: { deletedAt: null, fullName: dto.customerName },
            });
          }
          resolvedCustomerId = existing.id;
        } else {
          const code = `KH${Date.now().toString().slice(-6)}${Math.floor(
            Math.random() * 100,
          )
            .toString()
            .padStart(2, '0')}`;
          const newCustomer = await tx.customer.create({
            data: {
              storeId,
              code,
              fullName: dto.customerName,
              phone: dto.customerPhone,
            },
          });
          resolvedCustomerId = newCustomer.id;
        }
      }

      // 1. Sinh mã đơn
      const store = await tx.store.update({
        where: { id: storeId },
        data: { invoiceCounter: { increment: 1 } },
      });
      const code = generateOrderCode(store.invoiceCounter);

      // 2. Validate & build order items
      let subtotal = 0;
      const orderItems: Prisma.OrderItemCreateManyOrderInput[] = [];
      const inventoryTransactionData: {
        storeId: string;
        inventoryId: string;
        productId: string;
        variantId?: string;
        quantityChange: number;
        quantityBefore: number;
        quantityAfter: number;
        unitCost: Prisma.Decimal | null;
      }[] = [];

      for (const item of dto.items) {
        const product = await tx.product.findFirst({
          where: {
            id: item.productId,
            storeId,
            deletedAt: null,
            status: 'active',
          },
        });
        if (!product) {
          throw new BadRequestException(`Sản phẩm không tồn tại`);
        }

        const variant = item.variantId
          ? await tx.productVariant.findFirst({
              where: {
                id: item.variantId,
                productId: product.id,
                storeId,
                isActive: true,
              },
            })
          : null;

        if (item.variantId && !variant) {
          throw new BadRequestException(
            `Biến thể của sản phẩm "${product.name}" không tồn tại`,
          );
        }

        // Trừ tồn kho
        const inv = await tx.inventory.findFirst({
          where: {
            storeId,
            productId: item.productId,
            variantId: item.variantId ?? null,
          },
        });
        if (!inv || inv.quantity <= 0) {
          throw new BadRequestException(
            `Sản phẩm "${product.name}" đã hết hàng`,
          );
        }
        if (inv.quantity < item.quantity) {
          throw new BadRequestException(
            `Sản phẩm "${product.name}" chỉ còn ${inv.quantity} món`,
          );
        }

        // Không so version: nhập hàng cùng lúc không được làm hỏng lượt bán
        const [updated] = await tx.inventory.updateManyAndReturn({
          where: { id: inv.id, quantity: { gte: item.quantity } },
          data: {
            quantity: { decrement: item.quantity },
            version: { increment: 1 },
          },
        });
        if (!updated) {
          throw new BadRequestException(
            `Sản phẩm "${product.name}" vừa được cập nhật, vui lòng thử lại`,
          );
        }

        // Collect inventory transaction data (created after order for referenceId)
        inventoryTransactionData.push({
          storeId,
          inventoryId: inv.id,
          productId: item.productId,
          variantId: item.variantId,
          quantityChange: -item.quantity,
          quantityBefore: updated.quantity + item.quantity,
          quantityAfter: updated.quantity,
          unitCost: variant?.costPrice ?? product.costPrice,
        });

        const rawUnitPrice = variant?.price ?? product.price;
        if (rawUnitPrice === null || rawUnitPrice === undefined) {
          throw new BadRequestException(
            `Sản phẩm "${product.name}" chưa có giá bán`,
          );
        }
        const serverUnitPrice = Number(rawUnitPrice);
        if (!Number.isFinite(serverUnitPrice) || serverUnitPrice <= 0) {
          throw new BadRequestException(
            `Giá bán của sản phẩm "${product.name}" không hợp lệ`,
          );
        }
        // Khách đã được báo giá cũ (có khi đã chuyển khoản), không tự đổi tổng tiền
        if (item.unitPrice !== serverUnitPrice) {
          throw new ConflictException(
            `Giá của "${product.name}" vừa đổi thành ${serverUnitPrice.toLocaleString('vi-VN')}đ, vui lòng kiểm tra lại giỏ hàng`,
          );
        }

        const grossLineTotal = serverUnitPrice * item.quantity;
        const discount = toSafeAmount(item.discountAmount);
        if (discount >= grossLineTotal) {
          throw new BadRequestException(
            `Giảm giá của sản phẩm "${product.name}" không được làm giá trị dòng về 0 hoặc âm`,
          );
        }

        const lineTotal = grossLineTotal - discount;
        if (lineTotal <= 0) {
          throw new BadRequestException(
            `Giá trị dòng của sản phẩm "${product.name}" không hợp lệ`,
          );
        }
        subtotal += lineTotal;

        orderItems.push({
          productId: item.productId,
          variantId: item.variantId,
          productSnapshot: {
            name: variant ? `${product.name} - ${variant.name}` : product.name,
            sku: variant?.sku ?? product.sku,
          },
          unitPrice: serverUnitPrice,
          unitCost: variant?.costPrice ?? product.costPrice,
          quantity: item.quantity,
          discountAmount: discount,
          lineTotal,
        });
      }

      const orderDiscount = toSafeAmount(dto.discountAmount);
      if (orderDiscount >= subtotal) {
        throw new BadRequestException(
          'Giảm giá đơn hàng không được làm tổng đơn về 0 hoặc âm',
        );
      }

      const totalAmount = subtotal - orderDiscount;
      if (totalAmount <= 0) {
        throw new BadRequestException('Tổng đơn hàng phải lớn hơn 0');
      }
      if (!dto.payments || dto.payments.length === 0) {
        throw new BadRequestException(
          'Cần có ít nhất một phương thức thanh toán',
        );
      }
      const paidAmount = dto.payments.reduce((s, p) => s + p.amount, 0);
      if (paidAmount < totalAmount) {
        throw new BadRequestException('Số tiền thanh toán không đủ');
      }
      const nonCashAmount = dto.payments
        .filter((payment) => payment.method !== 'cash')
        .reduce((sum, payment) => sum + payment.amount, 0);
      if (nonCashAmount > totalAmount) {
        throw new BadRequestException(
          'Thanh toán chuyển khoản hoặc quẹt thẻ không được lớn hơn tổng đơn hàng',
        );
      }

      // 3. Tạo order
      const order = await tx.order.create({
        data: {
          storeId,
          code,
          clientRequestId: dto.clientRequestId,
          customerId: resolvedCustomerId,
          channel: 'pos',
          status: 'completed',
          subtotal,
          discountAmount: orderDiscount,
          discountType: dto.discountType,
          totalAmount,
          paidAmount,
          customerNote: dto.customerNote || null,
          createdById: userId,
          completedAt: new Date(),
          items: { createMany: { data: orderItems } },
        },
        include: { items: true },
      });

      // 3b. Ghi log inventory transactions với referenceId
      for (const txData of inventoryTransactionData) {
        await tx.inventoryTransaction.create({
          data: {
            storeId: txData.storeId,
            inventoryId: txData.inventoryId,
            productId: txData.productId,
            variantId: txData.variantId,
            type: 'sale',
            quantityChange: txData.quantityChange,
            quantityBefore: txData.quantityBefore,
            quantityAfter: txData.quantityAfter,
            unitCost: txData.unitCost,
            referenceType: 'order',
            referenceId: order.id,
            performedBy: userId,
          },
        });
      }

      // 4. Tạo payments
      for (const p of dto.payments) {
        await tx.payment.create({
          data: {
            orderId: order.id,
            storeId,
            method: p.method,
            amount: p.amount,
            status: 'completed',
            processedById: userId,
          },
        });
      }

      // 5. Cập nhật customer stats
      if (resolvedCustomerId) {
        await tx.customer.update({
          where: { id: resolvedCustomerId },
          data: {
            totalOrders: { increment: 1 },
            totalSpent: { increment: totalAmount },
            lastOrderAt: new Date(),
          },
        });
      }

      return toPosOrderResult(order, dto.payments);
    });
  }

  async cancel(id: string, user: JwtPayload, reason: string) {
    const { storeId, sub: userId } = user;
    const order = await this.findOne(id, storeId);
    if (order.status === 'cancelled') {
      throw new BadRequestException('Đơn hàng đã bị hủy');
    }
    if (order.status === 'completed' && user.role !== 'owner') {
      throw new ForbiddenException(
        'Chỉ chủ cửa hàng được hủy đơn hàng đã hoàn thành',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await lockStore(tx, storeId);
      // Chỉ một yêu cầu đổi được trạng thái, nên kho chỉ hoàn một lần
      const [cancelled] = await tx.order.updateManyAndReturn({
        where: { id, storeId, status: order.status },
        data: {
          status: 'cancelled',
          cancelledById: userId,
          cancelledReason: reason,
        },
      });
      if (!cancelled) {
        throw new BadRequestException(
          'Đơn hàng đã bị hủy hoặc vừa thay đổi, vui lòng tải lại',
        );
      }

      // Hoàn kho
      for (const item of order.items) {
        const inventory = await tx.inventory.findFirst({
          where: {
            storeId,
            productId: item.productId,
            variantId: item.variantId ?? null,
          },
        });

        if (!inventory) {
          throw new BadRequestException(
            'Không tìm thấy tồn kho để hoàn lại cho đơn hàng này',
          );
        }

        const updated = await tx.inventory.update({
          where: { id: inventory.id },
          data: {
            quantity: { increment: item.quantity },
            version: { increment: 1 },
          },
        });

        await tx.inventoryTransaction.create({
          data: {
            storeId,
            inventoryId: inventory.id,
            productId: item.productId,
            variantId: item.variantId ?? undefined,
            type: 'order_cancel',
            quantityChange: item.quantity,
            quantityBefore: updated.quantity - item.quantity,
            quantityAfter: updated.quantity,
            unitCost: item.unitCost,
            referenceType: 'order',
            referenceId: order.id,
            notes: reason,
            performedBy: userId,
          },
        });
      }

      // Hoàn customer stats
      if (order.customerId) {
        await tx.customer.updateMany({
          where: { id: order.customerId, storeId, totalOrders: { gt: 0 } },
          data: {
            totalOrders: { decrement: 1 },
            totalSpent: { decrement: order.totalAmount },
          },
        });
      }

      return cancelled;
    });
  }

  async complete(id: string, storeId: string) {
    await this.findOne(id, storeId);
    const [completed] = await this.prisma.order.updateManyAndReturn({
      where: { id, storeId, status: { not: 'cancelled' } },
      data: { status: 'completed', completedAt: new Date() },
    });
    if (!completed) {
      throw new BadRequestException('Đơn hàng đã bị hủy, không thể hoàn thành');
    }
    return completed;
  }

  async update(id: string, storeId: string, data: UpdateOrderDto) {
    await this.findOne(id, storeId);

    return this.prisma.order.update({
      where: { id },
      data: {
        ...(data.customerNote !== undefined && {
          customerNote: data.customerNote || null,
        }),
        ...(data.internalNote !== undefined && {
          internalNote: data.internalNote || null,
        }),
      },
      include: {
        customer: true,
        items: true,
        payments: true,
      },
    });
  }
}
