import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateProductDto, CreateVariantDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductQueryDto } from './dto/product-query.dto';
import { createSlug } from '../../common/utils/slug.util';
import { lockStore } from '../../common/utils/lock-store.util';
import { paginate } from '../../common/dto/pagination.dto';
import {
  extractProductCandidates,
  groupBoxesIntoLines,
  type OcrBox,
} from './ocr-parse.util';
import { Inventory, Prisma } from '@prisma/client';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';

type CategoryLookupClient = {
  category: {
    findFirst: (args: {
      where: Prisma.CategoryWhereInput;
      select?: { id?: boolean; storeId?: boolean };
    }) => Promise<{ id: string; storeId: string } | null>;
  };
};

// PostgreSQL trả dòng vừa sửa về cuối, nên phải xếp để thứ tự size không đổi sau mỗi lần sửa
const VARIANTS_IN_ORDER = {
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
} satisfies Prisma.Product$variantsArgs;

@Injectable()
export class ProductsService {
  constructor(private prisma: PrismaService) {}

  private getUploadDir() {
    return join(process.cwd(), 'uploads', 'products');
  }

  private getPublicBaseUrl() {
    const port = process.env.PORT ?? '4000';
    return process.env.BACKEND_PUBLIC_URL ?? `http://localhost:${port}`;
  }

  private withPublicAssetUrl<T extends { images?: Array<{ url: string }> }>(
    product: T,
  ): T {
    if (!product.images?.length) return product;

    return {
      ...product,
      images: product.images.map((image) => ({
        ...image,
        url: /^https?:\/\//i.test(image.url)
          ? image.url
          : `${this.getPublicBaseUrl()}${image.url.startsWith('/') ? '' : '/'}${image.url}`,
      })),
    };
  }

  private ensureImageFile(file: {
    mimetype: string;
    size: number;
    buffer: Buffer;
  }) {
    const allowedMimeTypes = new Map<string, string>([
      ['image/jpeg', '.jpg'],
      ['image/jpg', '.jpg'],
      ['image/png', '.png'],
      ['image/webp', '.webp'],
    ]);

    const normalizedMimeType = file.mimetype.toLowerCase();
    if (!allowedMimeTypes.has(normalizedMimeType)) {
      throw new BadRequestException(
        'Ảnh sản phẩm phải là file JPG, PNG hoặc WEBP',
      );
    }

    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException('Ảnh sản phẩm không được vượt quá 5MB');
    }

    const isJpeg =
      file.buffer.length >= 3 &&
      file.buffer[0] === 0xff &&
      file.buffer[1] === 0xd8 &&
      file.buffer[2] === 0xff;
    const isPng =
      file.buffer.length >= 8 &&
      file.buffer[0] === 0x89 &&
      file.buffer[1] === 0x50 &&
      file.buffer[2] === 0x4e &&
      file.buffer[3] === 0x47 &&
      file.buffer[4] === 0x0d &&
      file.buffer[5] === 0x0a &&
      file.buffer[6] === 0x1a &&
      file.buffer[7] === 0x0a;
    const isWebp =
      file.buffer.length >= 12 &&
      file.buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      file.buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    const detectedMimeType = isJpeg
      ? 'image/jpeg'
      : isPng
        ? 'image/png'
        : isWebp
          ? 'image/webp'
          : null;

    if (detectedMimeType !== normalizedMimeType) {
      throw new BadRequestException('Nội dung file ảnh không hợp lệ');
    }

    return allowedMimeTypes.get(normalizedMimeType) ?? '.jpg';
  }

  private async ensureCategoryBelongsToStore(
    client: CategoryLookupClient,
    storeId: string,
    categoryId?: string | null,
  ) {
    if (categoryId === undefined || categoryId === null) return;

    const category = await client.category.findFirst({
      where: { id: categoryId, storeId },
      select: { id: true, storeId: true },
    });

    if (!category) {
      throw new BadRequestException('Danh mục không tồn tại trong cửa hàng');
    }
  }

  async findAll(storeId: string, query: ProductQueryDto) {
    const where: Prisma.ProductWhereInput = {
      storeId,
      deletedAt: null,
      ...(query.categoryId && { categoryId: query.categoryId }),
      ...(query.status && { status: query.status }),
    };
    const skip = (query.page - 1) * query.limit;
    const matchedIds = query.search
      ? await this.findMatchingIds(
          storeId,
          query.search,
          Prisma.sql`${query.categoryId ? Prisma.sql`AND p."categoryId" = ${query.categoryId}` : Prisma.empty}
            ${query.status ? Prisma.sql`AND p.status = ${query.status}` : Prisma.empty}`,
        )
      : null;
    const pageIds = matchedIds?.slice(skip, skip + query.limit);

    const [rawData, total] = await Promise.all([
      this.prisma.product.findMany({
        where: pageIds ? { ...where, id: { in: pageIds } } : where,
        include: {
          category: true,
          variants: VARIANTS_IN_ORDER,
          images: { orderBy: { sortOrder: 'desc' }, take: 1 },
          inventory: true,
        },
        skip: pageIds ? 0 : skip,
        take: query.limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
      matchedIds ? matchedIds.length : this.prisma.product.count({ where }),
    ]);
    if (pageIds) {
      rawData.sort((a, b) => pageIds.indexOf(a.id) - pageIds.indexOf(b.id));
    }

    const data = rawData.map((product) => this.withPublicAssetUrl(product));

    return paginate(data, total, query.page, query.limit);
  }

  async create(storeId: string, userId: string, dto: CreateProductDto) {
    const slug = createSlug(dto.name) + '-' + Date.now();

    return this.prisma.$transaction(async (tx) => {
      await this.ensureCategoryBelongsToStore(tx, storeId, dto.categoryId);

      const product = await tx.product.create({
        data: {
          storeId,
          categoryId: dto.categoryId,
          name: dto.name,
          slug,
          description: dto.description,
          sku: dto.sku,
          barcode: dto.barcode,
          unit: dto.unit,
          hasVariants: dto.hasVariants ?? false,
          price: dto.price,
          costPrice: dto.costPrice,
          comparePrice: dto.comparePrice,
          status: dto.status ?? 'active',
          isPosVisible: dto.isPosVisible ?? true,
          tags: dto.tags ?? [],
          attributes: (dto.attributes ?? {}) as Prisma.InputJsonValue,
          createdBy: userId,
        },
      });

      // Tạo inventory cho sản phẩm không có biến thể
      if (!dto.hasVariants) {
        const inventory = await tx.inventory.create({
          data: {
            storeId,
            productId: product.id,
            quantity: dto.initialQuantity ?? 0,
            lowStockAlert: dto.lowStockAlert ?? 5,
          },
        });
        await this.logOpeningStock(tx, inventory, userId);
      }

      // Tạo variants nếu có
      if (dto.variants?.length) {
        for (const v of dto.variants) {
          await this.createVariant(
            tx,
            product.id,
            storeId,
            userId,
            v,
            dto.lowStockAlert,
          );
        }
      }

      const created = await tx.product.findUnique({
        where: { id: product.id },
        include: { variants: VARIANTS_IN_ORDER, inventory: true, images: true },
      });

      return created ? this.withPublicAssetUrl(created) : created;
    });
  }

  async findOne(id: string, storeId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, storeId, deletedAt: null },
      include: {
        category: true,
        variants: VARIANTS_IN_ORDER,
        images: { orderBy: { sortOrder: 'desc' } },
        inventory: true,
      },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    return this.withPublicAssetUrl(product);
  }

  async update(
    id: string,
    storeId: string,
    userId: string,
    dto: UpdateProductDto,
  ) {
    await this.findOne(id, storeId);
    await this.ensureCategoryBelongsToStore(
      this.prisma,
      storeId,
      dto.categoryId,
    );
    const variants = dto.variants ?? [];
    const newVariants = variants.filter((v) => !v.id);

    return this.prisma.$transaction(async (tx) => {
      await lockStore(tx, storeId);
      // Tồn kho trước, sản phẩm sau: cùng thứ tự khóa với bán hàng và nhập kho
      if (newVariants.length) {
        await this.clearStockBeforeFirstVariants(
          tx,
          id,
          storeId,
          userId,
          newVariants.reduce((sum, v) => sum + (v.initialQuantity ?? 0), 0),
        );
      }

      await tx.product.update({
        where: { id },
        data: {
          categoryId: dto.categoryId,
          name: dto.name,
          description: dto.description,
          sku: dto.sku,
          barcode: dto.barcode,
          unit: dto.unit,
          hasVariants: newVariants.length ? true : undefined,
          price: dto.price,
          costPrice: dto.costPrice,
          comparePrice: dto.comparePrice,
          status: dto.status ?? undefined,
          isPosVisible: dto.isPosVisible ?? undefined,
          tags: dto.tags ?? undefined,
          attributes: (dto.attributes ?? undefined) as
            | Prisma.InputJsonValue
            | undefined,
        },
      });

      for (const v of variants) {
        if (v.id) {
          const updated = await tx.productVariant.updateMany({
            where: { id: v.id, productId: id, storeId },
            data: {
              name: v.name,
              sku: v.sku,
              barcode: v.barcode,
              price: v.price,
              costPrice: v.costPrice,
              attributes: v.attributes ?? undefined,
            },
          });
          if (updated.count === 0) {
            throw new BadRequestException(
              `Phân loại "${v.name}" không thuộc sản phẩm này`,
            );
          }
          continue;
        }

        // Gửi lại cùng một form (mạng chậm) không được nhân đôi phân loại và tồn kho
        if (
          await tx.productVariant.count({
            where: { productId: id, name: v.name },
          })
        ) {
          throw new ConflictException(`Sản phẩm đã có phân loại "${v.name}"`);
        }
        await this.createVariant(tx, id, storeId, userId, v, dto.lowStockAlert);
      }

      return tx.product.findUnique({
        where: { id },
        include: { variants: VARIANTS_IN_ORDER, inventory: true },
      });
    });
  }

  private async createVariant(
    tx: Prisma.TransactionClient,
    productId: string,
    storeId: string,
    userId: string,
    v: CreateVariantDto,
    lowStockAlert?: number,
  ) {
    const variant = await tx.productVariant.create({
      data: {
        productId,
        storeId,
        name: v.name,
        sku: v.sku,
        barcode: v.barcode,
        price: v.price,
        costPrice: v.costPrice,
        attributes: v.attributes ?? {},
      },
    });
    const inventory = await tx.inventory.create({
      data: {
        storeId,
        productId,
        variantId: variant.id,
        quantity: v.initialQuantity ?? 0,
        lowStockAlert: lowStockAlert ?? 5,
      },
    });
    await this.logOpeningStock(tx, inventory, userId);
  }

  private async logOpeningStock(
    tx: Prisma.TransactionClient,
    inventory: Inventory,
    userId: string,
  ) {
    if (inventory.quantity === 0) return;
    await tx.inventoryTransaction.create({
      data: {
        storeId: inventory.storeId,
        inventoryId: inventory.id,
        productId: inventory.productId,
        variantId: inventory.variantId,
        type: 'adjustment_in',
        quantityChange: inventory.quantity,
        quantityBefore: 0,
        quantityAfter: inventory.quantity,
        notes: 'Tồn kho ban đầu',
        performedBy: userId,
      },
    });
  }

  // Khi sản phẩm có phân loại đầu tiên, tồn cũ được chia hết cho các phân loại rồi về 0.
  // Giữ lại dòng tồn cũ vì lịch sử kho và việc hủy đơn cũ còn cần tới nó.
  private async clearStockBeforeFirstVariants(
    tx: Prisma.TransactionClient,
    productId: string,
    storeId: string,
    userId: string,
    newQuantity: number,
  ) {
    if (await tx.productVariant.count({ where: { productId } })) return;

    const stock = await tx.inventory.findFirst({
      where: { storeId, productId, variantId: null },
    });
    if (!stock || stock.quantity === 0) return;

    if (newQuantity < stock.quantity) {
      throw new BadRequestException(
        `Sản phẩm đang còn ${stock.quantity} trong kho, nhưng các phân loại mới chỉ nhận ${newQuantity}. Hãy chia đủ ${stock.quantity} vào tồn kho ban đầu của các phân loại, hoặc điều chỉnh tồn kho trước.`,
      );
    }

    const cleared = await tx.inventory.updateMany({
      where: { id: stock.id, version: stock.version },
      data: { quantity: 0, version: { increment: 1 } },
    });
    if (cleared.count === 0) {
      throw new ConflictException(
        'Tồn kho vừa được cập nhật bởi người khác, vui lòng thử lại',
      );
    }
    await tx.inventoryTransaction.create({
      data: {
        storeId,
        inventoryId: stock.id,
        productId,
        type: 'adjustment_out',
        quantityChange: -stock.quantity,
        quantityBefore: stock.quantity,
        quantityAfter: 0,
        notes: 'Chuyển tồn kho sang phân loại',
        performedBy: userId,
      },
    });
  }

  async remove(id: string, storeId: string) {
    await this.findOne(id, storeId);
    // Bỏ SKU và barcode để sản phẩm khác dùng lại được
    const freeCodes = { sku: null, barcode: null };
    const [, , product] = await this.prisma.$transaction([
      lockStore(this.prisma, storeId),
      this.prisma.productVariant.updateMany({
        where: { productId: id },
        data: freeCodes,
      }),
      this.prisma.product.update({
        where: { id },
        data: { ...freeCodes, deletedAt: new Date() },
      }),
    ]);
    return product;
  }

  // Tìm không dấu theo tên, SKU, barcode (gồm cả phân loại); mã khớp hoàn toàn đứng đầu.
  // strpos thay cho ILIKE để % và _ chỉ là ký tự thường.
  private async findMatchingIds(
    storeId: string,
    q: string,
    filter: Prisma.Sql,
  ) {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH term AS (
        SELECT lower(unaccent(normalize(${q.trim()}::text, NFC))) AS q
      ), codes AS (
        SELECT "productId", lower(unaccent(normalize(code, NFC))) AS code
        FROM (
          SELECT id AS "productId", unnest(ARRAY[sku, barcode]) AS code
          FROM products WHERE "storeId" = ${storeId}
          UNION ALL
          SELECT "productId", unnest(ARRAY[sku, barcode])
          FROM product_variants WHERE "storeId" = ${storeId}
        ) raw
      )
      SELECT p.id
      FROM products p
      CROSS JOIN term
      LEFT JOIN codes c ON c."productId" = p.id AND strpos(c.code, term.q) > 0
      WHERE p."storeId" = ${storeId} AND p."deletedAt" IS NULL ${filter}
        AND (
          c.code IS NOT NULL
          OR strpos(lower(unaccent(normalize(p.name, NFC))), term.q) > 0
        )
      GROUP BY p.id
      ORDER BY COALESCE(bool_or(c.code = term.q), false) DESC,
        p."createdAt" DESC, p.id`;
    return rows.map((row) => row.id);
  }

  async search(storeId: string, q: string) {
    const ids = (
      await this.findMatchingIds(
        storeId,
        q,
        Prisma.sql`AND p."isPosVisible" AND p.status = 'active'`,
      )
    ).slice(0, 20);
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids }, storeId },
      include: {
        variants: VARIANTS_IN_ORDER,
        inventory: true,
        images: { orderBy: { sortOrder: 'desc' }, take: 1 },
      },
    });

    return products
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
      .map((product) => this.withPublicAssetUrl(product));
  }

  async findByBarcode(storeId: string, barcode: string) {
    const product = await this.prisma.product.findFirst({
      where: {
        storeId,
        deletedAt: null,
        OR: [{ barcode }, { variants: { some: { barcode } } }],
      },
      include: { variants: VARIANTS_IN_ORDER, inventory: true },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm');
    return product;
  }

  async attachImage(
    id: string,
    storeId: string,
    file: {
      originalname: string;
      mimetype: string;
      size: number;
      buffer: Buffer;
    },
  ) {
    const product = await this.findOne(id, storeId);
    const uploadDir = this.getUploadDir();
    await mkdir(uploadDir, { recursive: true });

    const fileExt = this.ensureImageFile(file);
    const fileName = `${product.id}-${Date.now()}${fileExt}`;
    const storageKey = `products/${fileName}`;
    const diskPath = join(uploadDir, fileName);
    const publicUrl = `/uploads/${storageKey}`;

    await writeFile(diskPath, file.buffer);

    const existingImageCount = await this.prisma.productImage.count({
      where: { productId: product.id },
    });

    const image = await this.prisma.productImage.create({
      data: {
        productId: product.id,
        url: publicUrl,
        storageKey,
        altText: product.name,
        sortOrder: existingImageCount,
        isPrimary: existingImageCount === 0,
      },
    });

    return image;
  }

  async ocrScan(
    storeId: string,
    file: {
      originalname: string;
      mimetype: string;
      size: number;
      buffer: Buffer;
    },
  ) {
    this.ensureImageFile(file);

    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: { settings: true },
    });
    const settings = (store?.settings ?? {}) as { ocrServerUrl?: string };
    // Ưu tiên cấu hình trong Cài đặt cửa hàng, fallback về biến môi trường
    const ocrServerUrl =
      settings.ocrServerUrl?.trim() || process.env.OCR_SERVER_URL?.trim();
    if (!ocrServerUrl) {
      throw new BadRequestException(
        'Chưa cấu hình máy chủ OCR. Điền vào Cài đặt → Máy chủ OCR hoặc đặt biến môi trường OCR_SERVER_URL (VD: http://192.168.1.50:8000)',
      );
    }
    const ocrUrl = URL.canParse(ocrServerUrl) ? new URL(ocrServerUrl) : null;
    if (!ocrUrl || !['http:', 'https:'].includes(ocrUrl.protocol)) {
      throw new BadRequestException(
        'Địa chỉ máy chủ OCR không hợp lệ. Nhập dạng http://192.168.1.50:8000',
      );
    }

    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
      file.originalname || 'scan.jpg',
    );

    let res: Response;
    try {
      // Chỉ dùng origin và không theo chuyển hướng, để cấu hình không trỏ được tới đường dẫn khác
      res = await fetch(`${ocrUrl.origin}/upload`, {
        method: 'POST',
        redirect: 'error',
        body: form,
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new BadRequestException(
        'Không kết nối được máy chủ OCR. Kiểm tra iPhone đang mở app OCR Server và cùng mạng với máy chủ.',
      );
    }
    if (!res.ok) {
      throw new BadRequestException(`Máy chủ OCR trả lỗi HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      success?: boolean;
      message?: string;
      ocr_result?: string;
      ocr_boxes?: OcrBox[];
    };
    if (!json?.success) {
      throw new BadRequestException(
        json?.message || 'Máy chủ OCR xử lý ảnh thất bại',
      );
    }

    // Có server OCR chỉ trả ocr_result (text) mà không kèm ocr_boxes
    // → fallback tách text thô thành dòng để vẫn có ứng viên sản phẩm
    let lines = groupBoxesIntoLines(json.ocr_boxes ?? []);
    if (lines.length === 0 && json.ocr_result?.trim()) {
      lines = json.ocr_result
        .split(/\r?\n/)
        .map((text) => text.trim())
        .filter(Boolean)
        .map((text, i) => ({ text, y: i, h: 1 }));
    }
    const candidates = extractProductCandidates(lines);

    return {
      rawText: json.ocr_result ?? '',
      lines: lines.map((line) => line.text),
      candidates,
    };
  }
}
