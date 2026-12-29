import { ShiftsService } from './shifts.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('ShiftsService.close', () => {
  it('chỉ tính tiền mặt còn lại trong két sau khi thối', async () => {
    const orders = [
      // Tiền mặt, khách đưa 500k cho đơn 320k
      { totalAmount: 320000, paidAmount: 500000, payments: [500000] },
      // Chuyển khoản toàn bộ
      { totalAmount: 200000, paidAmount: 200000, payments: [] },
      // Chuyển khoản 100k + tiền mặt 100k cho đơn 150k
      { totalAmount: 150000, paidAmount: 200000, payments: [100000] },
    ].map((order) => ({
      ...order,
      payments: order.payments.map((amount) => ({ amount })),
    }));
    const update = jest.fn();
    const prisma = {
      shift: {
        findFirst: () =>
          Promise.resolve({ openedById: 'u1', openingCash: 1000000 }),
        update,
      },
      order: { findMany: () => Promise.resolve(orders) },
    } as unknown as PrismaService;

    await new ShiftsService(prisma).close('s1', 'store', 'u1', 1360000);

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          expectedCash: 1370000,
          cashDifference: -10000,
          totalOrders: 3,
          totalRevenue: 670000,
        }) as unknown,
      }),
    );
  });
});
