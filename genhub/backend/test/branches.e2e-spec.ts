import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';

const databaseUrl = process.env.TEST_DATABASE_URL;

(databaseUrl ? describe : describe.skip)('owner branches', () => {
  let app: INestApplication;

  afterAll(async () => app?.close());

  it('manages four stores and isolates stock, staff, and report totals', async () => {
    process.env.DATABASE_URL = databaseUrl;
    process.env.JWT_SECRET ??= `branches-${randomUUID()}`;

    const { AppModule } = jest.requireActual<typeof import('../src/app.module')>('../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }));
    await app.init();

    const prisma = app.get(PrismaService);
    const jwt = app.get(JwtService);
    const suffix = randomUUID();
    const home = await prisma.store.create({ data: { name: 'Cửa hàng chính', slug: `home-${suffix}` } });
    const unrelated = await prisma.store.create({ data: { name: 'Cửa hàng khác', slug: `other-${suffix}` } });
    const ownerRole = await prisma.role.create({
      data: { name: 'Chủ cửa hàng', slug: 'owner', storeId: home.id },
    });
    const owner = await prisma.user.create({
      data: { storeId: home.id, roleId: ownerRole.id, fullName: 'Chủ cửa hàng', isOwner: true },
    });
    const ownerAuth = `Bearer ${jwt.sign({ sub: owner.id })}`;
    const api = request(app.getHttpServer());

    const branches = await api.get('/auth/branches').set('Authorization', ownerAuth).expect(200);
    expect(branches.body.map((branch: { id: string }) => branch.id)).toEqual([home.id]);

    const created = await Promise.all(
      [1, 2, 3].map((number) =>
        api.post('/auth/branches').set('Authorization', ownerAuth)
          .send({ name: `Chi nhánh ${number}` }).expect(201),
      ),
    );
    const branchIds = created.map(({ body }) => body.id as string);
    const [branchId, siblingId] = branchIds;
    const list = await api.get('/auth/branches').set('Authorization', ownerAuth).expect(200);
    expect(list.body).toHaveLength(4);
    expect(list.body[0].id).toBe(home.id);
    expect(list.body.slice(1).map((branch: { id: string }) => branch.id))
      .toEqual(expect.arrayContaining(branchIds));

    const staffRole = await prisma.role.create({
      data: { name: 'Thu ngân', slug: 'staff', storeId: branchId },
    });
    const staff = await prisma.user.create({
      data: { storeId: branchId, roleId: staffRole.id, fullName: 'Thu ngân' },
    });
    const staffAuth = `Bearer ${jwt.sign({ sub: staff.id })}`;

    const product = await api.post('/products')
      .set('Authorization', ownerAuth).set('x-branch-id', branchId)
      .send({ name: 'Bánh mì', price: 100, initialQuantity: 2 }).expect(201);
    expect(product.body.storeId).toBe(branchId);
    await api.get(`/products/${product.body.id}`).set('Authorization', ownerAuth).expect(404);
    await api.post('/shifts/open').set('Authorization', ownerAuth).set('x-branch-id', branchId)
      .send({ openingCash: 100 }).expect(201);

    const date = new Date('2026-12-28T17:00:00Z'); // 00:00 ngày 29 tại Việt Nam
    await prisma.order.createMany({
      data: [
        { storeId: branchId, status: 'completed', amount: 100, createdAt: date },
        { storeId: siblingId, status: 'completed', amount: 200, createdAt: date },
        { storeId: branchId, status: 'cancelled', amount: 900, createdAt: date },
        { storeId: unrelated.id, status: 'completed', amount: 900, createdAt: date },
        { storeId: branchId, status: 'completed', amount: 900, createdAt: new Date('2026-12-29T17:00:00Z') },
      ].map(({ amount, ...order }) => ({
        ...order,
        code: randomUUID(),
        subtotal: amount,
        totalAmount: amount,
        paidAmount: amount,
      })),
    });

    const report = await api.get('/reports/branches?from=2026-12-29&to=2026-12-29')
      .set('Authorization', ownerAuth).expect(200);
    expect(report.body.totals).toEqual({ revenue: 300, orders: 2 });
    expect(report.body.branches).toHaveLength(4);
    expect(report.body.branches.find((branch: { id: string }) => branch.id === branchId))
      .toMatchObject({ revenue: 100, orders: 1, lowStockCount: 1, openShifts: 1 });
    await api.get('/reports/branches?from=2026-02-30').set('Authorization', ownerAuth).expect(400);

    const me = await api.get('/auth/me').set('Authorization', ownerAuth)
      .set('x-branch-id', branchId).expect(200);
    expect(me.body).toMatchObject({ homeStoreId: home.id, store: { id: branchId } });

    await api.get('/auth/me').set('Authorization', staffAuth)
      .expect(200).expect(({ body }) => expect(body.store.id).toBe(branchId));
    await api.get('/auth/me').set('Authorization', staffAuth).set('x-branch-id', siblingId).expect(403);
    await api.get('/auth/me').set('Authorization', ownerAuth).set('x-branch-id', unrelated.id).expect(403);
    await api.get('/auth/branches').set('Authorization', staffAuth).expect(403);
    await api.get('/reports/branches').set('Authorization', staffAuth).expect(403);
  });
});
