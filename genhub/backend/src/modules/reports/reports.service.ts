import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SELLABLE_STOCK } from '../inventory/inventory.service';

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parseReportDate(value: string) {
  if (ISO_DATE_ONLY.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day) - VIETNAM_OFFSET_MS);
  }
  return new Date(value);
}

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService) {}

  private formatChartDate(date: Date) {
    const year = date.getFullYear();
    const month = `${date.getMonth() + 1}`.padStart(2, '0');
    const day = `${date.getDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  async dashboard(storeId: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const [todayOrders, todayRevenue, newCustomers, lowStockCount] =
      await Promise.all([
        this.prisma.order.count({
          where: {
            storeId,
            deletedAt: null,
            status: { in: ['completed', 'confirmed', 'processing'] },
            createdAt: { gte: today, lt: tomorrow },
          },
        }),
        this.prisma.order.aggregate({
          where: {
            storeId,
            status: 'completed',
            deletedAt: null,
            createdAt: { gte: today, lt: tomorrow },
          },
          _sum: { totalAmount: true },
        }),
        this.prisma.customer.count({
          where: { storeId, deletedAt: null, createdAt: { gte: today } },
        }),
        this.prisma.inventory.findMany({
          where: { storeId, ...SELLABLE_STOCK },
          select: {
            quantity: true,
            lowStockAlert: true,
          },
        }),
      ]);

    // Doanh thu 7 ngày
    const sevenDaysAgo = new Date(today);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    const revenueOrders = await this.prisma.order.findMany({
      where: {
        storeId,
        status: 'completed',
        deletedAt: null,
        createdAt: { gte: sevenDaysAgo },
      },
      select: {
        createdAt: true,
        totalAmount: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const chartMap = new Map<
      string,
      { date: string; revenue: number; orders: number }
    >();

    for (const order of revenueOrders) {
      const dateKey = this.formatChartDate(order.createdAt);
      const current = chartMap.get(dateKey) ?? {
        date: dateKey,
        revenue: 0,
        orders: 0,
      };
      current.revenue += Number(order.totalAmount ?? 0);
      current.orders += 1;
      chartMap.set(dateKey, current);
    }

    const revenueChart = Array.from(chartMap.values());

    // Top 5 sản phẩm bán chạy
    const topItems = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: {
        order: {
          storeId,
          status: 'completed',
          deletedAt: null,
          createdAt: { gte: sevenDaysAgo },
        },
      },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 5,
    });

    // Join product names
    const productIds = topItems.map((i) => i.productId);
    const products = productIds.length
      ? await this.prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, sku: true },
        })
      : [];
    const topProducts = topItems.map((item) => ({
      ...item,
      _sum: {
        quantity: Number(item._sum.quantity ?? 0),
        lineTotal: Number(item._sum.lineTotal ?? 0),
      },
      product: products.find((p) => p.id === item.productId) ?? null,
    }));

    return {
      revenue: { total: Number(todayRevenue._sum.totalAmount ?? 0) },
      orders: { total: todayOrders },
      newCustomers: { total: newCustomers },
      lowStockCount: lowStockCount.filter(
        (item) => item.quantity <= item.lowStockAlert,
      ).length,
      revenueChart,
      topProducts,
    };
  }

  async revenue(storeId: string, from?: string, to?: string) {
    const fromDate = from ? parseReportDate(from) : undefined;
    const toDate = to ? parseReportDate(to) : undefined;
    if (fromDate && isNaN(fromDate.getTime())) {
      throw new BadRequestException(
        'Invalid "from" date format. Use ISO 8601.',
      );
    }
    if (toDate && isNaN(toDate.getTime())) {
      throw new BadRequestException('Invalid "to" date format. Use ISO 8601.');
    }
    const toIsDateOnly = !!to && ISO_DATE_ONLY.test(to);
    const where = {
      storeId,
      status: 'completed' as const,
      deletedAt: null,
      ...((from || to) && {
        createdAt: {
          ...(fromDate && { gte: fromDate }),
          ...(toDate && {
            [toIsDateOnly ? 'lt' : 'lte']: toIsDateOnly
              ? new Date(toDate.getTime() + 24 * 60 * 60 * 1000)
              : toDate,
          }),
        },
      }),
    };
    const orders = await this.prisma.order.findMany({
      where,
      select: { totalAmount: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const total = orders.reduce((sum, o) => sum + Number(o.totalAmount), 0);
    return { total, orders };
  }

  async topProducts(storeId: string, limit = 10) {
    if (!Number.isFinite(limit) || limit <= 0) {
      throw new BadRequestException('Limit phải lớn hơn 0');
    }

    const items = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: {
        order: { storeId, status: 'completed', deletedAt: null },
      },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: Math.min(limit, 50),
    });

    const productIds = items.map((i) => i.productId);
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true, sku: true },
    });

    return items.map((item) => ({
      ...item,
      _sum: {
        quantity: Number(item._sum.quantity ?? 0),
        lineTotal: Number(item._sum.lineTotal ?? 0),
      },
      product: products.find((p) => p.id === item.productId),
    }));
  }
}
