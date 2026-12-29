import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { lockStore } from '../../common/utils/lock-store.util';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class ShiftsService {
  constructor(private prisma: PrismaService) {}

  async open(storeId: string, userId: string, openingCash: number) {
    return this.prisma.$transaction(async (tx) => {
      await lockStore(tx, storeId);
      const existing = await tx.shift.findFirst({
        where: { storeId, openedById: userId, status: 'open' },
      });
      if (existing) {
        throw new BadRequestException(
          'Bạn đang có ca mở, vui lòng đóng ca trước',
        );
      }

      return tx.shift.create({
        data: { storeId, openedById: userId, openingCash, status: 'open' },
      });
    });
  }

  async close(
    id: string,
    storeId: string,
    userId: string,
    closingCash: number,
    notes?: string,
    canCloseOthers = false,
  ) {
    const shift = await this.prisma.shift.findFirst({
      where: {
        id,
        storeId,
        status: 'open',
        ...(!canCloseOthers && { openedById: userId }),
      },
    });
    if (!shift) throw new NotFoundException('Không tìm thấy ca đang mở');

    // Tính doanh thu và tiền mặt của thu ngân mở ca (đơn đã hủy không còn 'completed')
    const closedAt = new Date();
    const orders = await this.prisma.order.findMany({
      where: {
        storeId,
        createdById: shift.openedById,
        status: 'completed',
        deletedAt: null,
        createdAt: { gte: shift.openedAt, lte: closedAt },
      },
      select: {
        totalAmount: true,
        paidAmount: true,
        payments: { where: { method: 'cash' }, select: { amount: true } },
      },
    });

    let totalRevenue = 0;
    let expectedCash = Number(shift.openingCash);
    for (const order of orders) {
      const total = Number(order.totalAmount);
      const cashPaid = order.payments.reduce((s, p) => s + Number(p.amount), 0);
      const nonCashPaid = Number(order.paidAmount) - cashPaid;
      const cashRequired = Math.max(0, total - nonCashPaid);
      totalRevenue += total;
      // Payment lưu số tiền khách đưa, phần dư đã thối lại nên không còn trong két
      expectedCash += Math.min(cashPaid, cashRequired);
    }

    return this.prisma.shift.update({
      where: { id, status: 'open' },
      data: {
        closedById: userId,
        closingCash,
        expectedCash,
        cashDifference: closingCash - expectedCash,
        totalOrders: orders.length,
        totalRevenue,
        notes,
        closedAt,
        status: 'closed',
      },
    });
  }

  async current(storeId: string, userId: string) {
    return this.prisma.shift.findFirst({
      where: { storeId, openedById: userId, status: 'open' },
    });
  }

  async findAll(storeId: string) {
    return this.prisma.shift.findMany({
      where: { storeId },
      include: {
        openedBy: { select: { fullName: true } },
        closedBy: { select: { fullName: true } },
      },
      orderBy: { openedAt: 'desc' },
      take: 50,
    });
  }
}
