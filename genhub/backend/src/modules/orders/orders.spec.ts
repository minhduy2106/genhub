import { randomUUID } from 'crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import { App } from 'supertest/types';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryModule } from '../inventory/inventory.module';
import { InventoryService } from '../inventory/inventory.service';
import { ProductsService } from '../products/products.service';
import { OrdersModule } from './orders.module';

// Cần PostgreSQL đã migrate và bỏ được: TEST_DATABASE_URL=postgresql://... npx jest orders
const url = process.env.TEST_DATABASE_URL;

(url ? describe : describe.skip)('orders', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storeId: string;
  let userId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const module = await Test.createTestingModule({
      imports: [PrismaModule, OrdersModule, InventoryModule],
    }).compile();
    app = module.createNestApplication();
    app.use(
      (
        req: Request & { user?: unknown },
        _res: Response,
        next: NextFunction,
      ) => {
        req.user = {
          sub: userId,
          storeId,
          role: req.headers['x-role'],
          permissions: [
            'orders:create',
            'orders:update',
            'orders:cancel',
            'inventory:adjust',
          ],
        };
        next();
      },
    );
    app.useGlobalGuards(new PermissionsGuard(app.get(Reflector)));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    // Một cổng cố định: supertest mở và đóng server theo từng request khi chưa listen
    await app.listen(0);
    prisma = app.get(PrismaService);

    const store = await prisma.store.create({
      data: { name: 'Test', slug: randomUUID() },
    });
    storeId = store.id;
    const role = await prisma.role.create({
      data: { storeId, name: 'Staff', slug: 'staff' },
    });
    const user = await prisma.user.create({
      data: { storeId, roleId: role.id, fullName: 'Test' },
    });
    userId = user.id;
  });

  afterAll(() => app?.close());

  async function createProduct(quantity: number) {
    const product = await prisma.product.create({
      data: { storeId, name: 'Sữa', slug: randomUUID(), price: 1000 },
    });
    await prisma.inventory.create({
      data: { storeId, productId: product.id, quantity },
    });
    return product.id;
  }

  const stockOf = async (productId: string) =>
    (await prisma.inventory.findFirstOrThrow({ where: { productId } }))
      .quantity;

  const sale = (productId: string, extra: object = {}) => ({
    items: [{ productId, variantId: null, quantity: 1, unitPrice: 1000 }],
    payments: [{ method: 'cash', amount: 5000 }],
    ...extra,
  });

  const sell = (body: object, role = 'staff') =>
    request(app.getHttpServer())
      .post('/orders/pos')
      .set('x-role', role)
      .send(body);

  const patch = (path: string, body: object, role = 'staff') =>
    request(app.getHttpServer())
      .patch(`/orders/${path}`)
      .set('x-role', role)
      .send(body);

  const times = <T>(count: number, run: (index: number) => PromiseLike<T>) =>
    Promise.all(Array.from({ length: count }, (_, i) => run(i)));

  const orderId = (res: { body: unknown }) =>
    (res.body as { order: { id: string } }).order.id;

  it('sells once for 20 parallel requests with the same clientRequestId', async () => {
    const productId = await createProduct(50);
    const body = sale(productId, { clientRequestId: randomUUID() });
    const before = await prisma.store.findUniqueOrThrow({
      where: { id: storeId },
    });

    const results = await times(20, () => sell(body));

    expect(results.map((r) => r.status)).toEqual(Array(20).fill(201));
    results.forEach((r) => expect(r.body).toEqual(results[0].body));
    expect(results[0].body).toMatchObject({
      order: { totalAmount: 1000, status: 'completed' },
      changeAmount: 4000,
    });
    expect(await prisma.orderItem.count({ where: { productId } })).toBe(1);
    expect(await stockOf(productId)).toBe(49);
    const after = await prisma.store.findUniqueOrThrow({
      where: { id: storeId },
    });
    expect(after.invoiceCounter - before.invoiceCounter).toBe(1);
  });

  it('sells exactly the 5 units in stock to 20 parallel orders', async () => {
    const productId = await createProduct(5);

    const results = await times(20, () =>
      sell(sale(productId, { clientRequestId: randomUUID() })),
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 400)).toHaveLength(15);
    expect(await stockOf(productId)).toBe(0);
  });

  it('keeps selling and voiding while receipts list the same products in opposite order', async () => {
    const productIds = await times(3, () => createProduct(100));
    const body = sale(productIds[0], {
      items: productIds.map((productId) => ({
        productId,
        quantity: 1,
        unitPrice: 1000,
      })),
    });
    const receive = () =>
      times(10, (i) =>
        app.get(InventoryService).purchase(
          storeId,
          userId,
          // Phiếu nhập cũng ngược thứ tự lẫn nhau
          (i % 2 ? productIds : productIds.toReversed()).map((productId) => ({
            productId,
            quantity: 2,
            unitCost: 500,
          })),
        ),
      );

    const [sold] = await Promise.all([times(10, () => sell(body)), receive()]);
    const [voided] = await Promise.all([
      times(10, (i) =>
        patch(`${orderId(sold[i])}/cancel`, { reason: 'Trả hàng' }, 'owner'),
      ),
      receive(),
    ]);

    expect(sold.map((r) => r.status)).toEqual(Array(10).fill(201));
    expect(voided.map((r) => r.status)).toEqual(Array(10).fill(200));
    for (const productId of productIds) {
      expect(await stockOf(productId)).toBe(140);
      const ledger = await prisma.inventoryTransaction.findMany({
        where: { productId },
      });
      expect(ledger).toHaveLength(40);
      ledger.forEach((t) =>
        expect(t.quantityBefore + t.quantityChange).toBe(t.quantityAfter),
      );
      // Các dòng nối nhau từ 100 đến 140, không dòng nào đọc số cũ
      const sorted = (list: number[]) => list.sort((x, y) => x - y);
      expect(sorted([...ledger.map((t) => t.quantityBefore), 140])).toEqual(
        sorted([...ledger.map((t) => t.quantityAfter), 100]),
      );
    }
  });

  it('refuses a resent sale whose order was cancelled', async () => {
    const productId = await createProduct(5);
    const body = sale(productId, { clientRequestId: randomUUID() });
    const id = orderId(await sell(body).expect(201));
    await patch(`${id}/cancel`, { reason: 'Nhập nhầm' }, 'owner').expect(200);

    await sell(body).expect(409);
    expect(await stockOf(productId)).toBe(5);
  });

  it('refuses a sale at a price that has changed', async () => {
    const productId = await createProduct(5);
    await prisma.product.update({
      where: { id: productId },
      data: { price: 900 },
    });

    await sell(sale(productId)).expect(409);
    expect(await stockOf(productId)).toBe(5);
  });

  it('logs opening stock and refuses receipts the POS cannot sell', async () => {
    const products = new ProductsService(prisma);
    const receive = (productId: string, variantId?: string) =>
      app
        .get(InventoryService)
        .purchase(storeId, userId, [
          { productId, variantId, quantity: 3, unitCost: 500 },
        ]);
    const plain = await products.create(storeId, userId, {
      name: 'Bình sữa',
      price: 1000,
      initialQuantity: 12,
    });
    const sized = await products.create(storeId, userId, {
      name: 'Bỉm',
      price: 1000,
      hasVariants: true,
      variants: [{ name: 'M', price: 1000, initialQuantity: 4 }],
    });

    const ledger = await prisma.inventoryTransaction.findMany({
      where: { productId: { in: [plain!.id, sized!.id] } },
      orderBy: { quantityAfter: 'desc' },
    });
    expect(ledger.map((t) => [t.quantityBefore, t.quantityAfter])).toEqual([
      [0, 12],
      [0, 4],
    ]);

    await expect(receive(sized!.id)).rejects.toThrow('Không tìm thấy tồn kho');
    // Sản phẩm chia size sau khi tạo vẫn còn dòng tồn cũ không gắn size
    const split = await createProduct(2);
    await products.update(split, storeId, userId, {
      name: 'Sữa',
      variants: [{ name: 'L', price: 1000, initialQuantity: 2 }],
    });
    await expect(receive(split)).rejects.toThrow('chọn phân loại');
    await receive(sized!.id, sized!.variants[0].id);
    await prisma.product.update({
      where: { id: plain!.id },
      data: { deletedAt: new Date() },
    });
    await expect(receive(plain!.id)).rejects.toThrow('Không tìm thấy tồn kho');
  });

  it('creates a new customer once for 3 parallel sales', async () => {
    const productId = await createProduct(10);

    const results = await times(3, () =>
      sell(
        sale(productId, { customerName: 'Khách mới', customerPhone: '0902' }),
      ),
    );

    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(
      await prisma.customer.findMany({ where: { storeId, phone: '0902' } }),
    ).toMatchObject([{ totalOrders: 3 }]);
  });

  it('restores stock and customer totals once for 10 parallel cancels', async () => {
    const productId = await createProduct(10);
    const customer = await prisma.customer.create({
      data: { storeId, fullName: 'Lan', totalOrders: 3, totalSpent: 9000 },
    });
    const id = orderId(
      await sell(sale(productId, { customerId: customer.id })),
    );

    const results = await times(10, () =>
      patch(`${id}/cancel`, { reason: ' Bấm nhầm ' }, 'owner'),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 400)).toHaveLength(9);
    expect(await stockOf(productId)).toBe(10);
    expect(
      await prisma.customer.findUniqueOrThrow({ where: { id: customer.id } }),
    ).toMatchObject({ totalOrders: 3 });
    const { totalSpent } = await prisma.customer.findUniqueOrThrow({
      where: { id: customer.id },
    });
    expect(Number(totalSpent)).toBe(9000);
    expect(
      await prisma.order.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({
      status: 'cancelled',
      cancelledById: userId,
      cancelledReason: 'Bấm nhầm',
    });
    expect((await patch(`${id}/complete`, {}, 'owner')).status).toBe(400);
  });

  it('does not deadlock when sales and cancels touch the same products in opposite order', async () => {
    const [a, b] = [await createProduct(100), await createProduct(100)];
    const line = (productId: string) => ({
      productId,
      quantity: 1,
      unitPrice: 1000,
    });
    const sold = await times(10, () =>
      sell(sale(a, { items: [line(a), line(b)] })),
    );

    const results = await times(20, (i) =>
      i % 2
        ? sell(sale(a, { items: [line(b), line(a)] }))
        : patch(
            `${orderId(sold[i / 2])}/cancel`,
            { reason: 'Trả hàng' },
            'owner',
          ),
    );

    expect(results.filter((r) => r.status >= 400)).toHaveLength(0);
    expect([await stockOf(a), await stockOf(b)]).toEqual([90, 90]);
  });

  it('lets only the owner change a stock count', async () => {
    const productId = await createProduct(5);
    const adjust = (role: string) =>
      request(app.getHttpServer())
        .post('/inventory/adjustment')
        .set('x-role', role)
        .send({ productId, expectedQuantity: 5, newQuantity: 3 });

    await adjust('staff').expect(403);
    expect(await stockOf(productId)).toBe(5);
    await adjust('owner').expect(201);
    expect(await stockOf(productId)).toBe(3);
  });

  it('refuses staff discounts and staff cancelling a completed order', async () => {
    const productId = await createProduct(10);
    const lineDiscount = {
      items: [{ productId, quantity: 1, unitPrice: 1000, discountAmount: 100 }],
    };
    const orderDiscount = { discountAmount: 100 };

    expect((await sell(sale(productId, orderDiscount))).status).toBe(403);
    expect((await sell(sale(productId, lineDiscount))).status).toBe(403);
    expect(await stockOf(productId)).toBe(10);
    expect((await sell(sale(productId, orderDiscount), 'owner')).status).toBe(
      201,
    );

    const id = orderId(await sell(sale(productId, { discountAmount: 0 })));
    expect((await patch(`${id}/cancel`, { reason: 'x' })).status).toBe(403);
    expect(await stockOf(productId)).toBe(8);

    await prisma.order.update({ where: { id }, data: { status: 'pending' } });
    expect((await patch(`${id}/cancel`, { reason: 'x' })).status).toBe(200);
    expect(await stockOf(productId)).toBe(9);
  });

  it('revives a deleted customer with the same phone', async () => {
    const productId = await createProduct(10);
    const deleted = await prisma.customer.create({
      data: {
        storeId,
        fullName: 'Tên cũ',
        phone: '0901',
        deletedAt: new Date(),
      },
    });

    const res = await sell(
      sale(productId, { customerName: 'Tên mới', customerPhone: '0901' }),
    );

    expect(res.status).toBe(201);
    expect(
      await prisma.customer.findUniqueOrThrow({ where: { id: deleted.id } }),
    ).toMatchObject({ deletedAt: null, fullName: 'Tên mới', totalOrders: 1 });
  });

  it('validates request bodies', async () => {
    const productId = await createProduct(10);
    const payment = (method: string, amount: number) => ({
      payments: [{ method, amount }],
    });
    const id = orderId(
      await sell(sale(productId, { customerNote: 'Gói quà' })),
    );
    expect(
      await prisma.order.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({ customerNote: 'Gói quà' });

    const bad = [
      await sell(sale(productId, payment('momo', 1000))),
      await sell(sale(productId, payment('bank_transfer', 10000))),
      await sell(sale(productId, payment('cash', 1000.5))),
      await sell(sale(productId, { clientRequestId: 'abc' })),
      await sell(sale(productId, { discountType: 'percent' }), 'owner'),
      await patch(`${id}/cancel`, {}, 'owner'),
      await patch(`${id}/cancel`, { reason: '  ' }, 'owner'),
      await patch(id, { status: 'cancelled' }, 'owner'),
    ];
    expect(bad.map((r) => r.status)).toEqual(Array(8).fill(400));

    const updated = await patch(id, { customerNote: 'Giao chiều' });
    expect(updated.body).toMatchObject({ customerNote: 'Giao chiều' });
  });
});
