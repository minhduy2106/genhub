import { ValidationPipe } from '@nestjs/common';
import { UpdateProductDto } from './update-product.dto';

// Cùng cấu hình với main.ts
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});
const parse = (body: unknown) =>
  pipe.transform(body, {
    type: 'body',
    metatype: UpdateProductDto,
  }) as Promise<UpdateProductDto>;

describe('UpdateProductDto', () => {
  it.each([
    { storeId: 'other-store' },
    { inventory: { updateMany: { where: {}, data: { quantity: 999 } } } },
    { price: -5 },
    { name: null },
    { variants: [{ name: 'M', price: -1 }] },
    { variants: [{ name: 'M', price: 1, storeId: 'other-store' }] },
  ])('rejects %j', async (body) => {
    await expect(parse(body)).rejects.toThrow();
  });

  it('accepts a partial body and stores empty codes as null', async () => {
    const dto = await parse({
      sku: ' ',
      variants: [{ name: 'M', price: 1000, barcode: '' }],
    });
    expect(dto.name).toBeUndefined();
    expect(dto.sku).toBeNull();
    expect(dto.variants?.[0].barcode).toBeNull();
  });

  it('rejects an object where the product name must be a string', async () => {
    await expect(parse({ name: { set: 'x' } })).rejects.toThrow();
  });
});
