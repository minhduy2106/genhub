import { CustomersService } from './customers.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('CustomersService.create', () => {
  it('không chuyển trường lạ trong body xuống Prisma', async () => {
    const create = jest.fn();
    const prisma = { customer: { create } } as unknown as PrismaService;
    const body = {
      fullName: 'A',
      orders: { create: { code: 'X' } },
      storeId: 'store-khac',
    };

    await new CustomersService(prisma).create('store', body);

    expect(create).toHaveBeenCalledWith({
      data: { storeId: 'store', fullName: 'A', phone: null, code: null },
    });
  });
});
