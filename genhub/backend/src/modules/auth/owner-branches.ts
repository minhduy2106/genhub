import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtPayload } from '../../common/decorators/current-user.decorator';

export async function listOwnerBranches(
  prisma: PrismaService,
  user: JwtPayload,
) {
  if (user.role !== 'owner' || !user.isOwner) {
    throw new ForbiddenException('Chỉ chủ cửa hàng được xem toàn chuỗi');
  }
  const homeStoreId = user.homeStoreId ?? user.storeId;
  const home = await prisma.store.findFirst({
    where: { id: homeStoreId, isActive: true, parentStoreId: null },
    select: { id: true, name: true, address: true, phone: true },
  });
  if (!home) throw new ForbiddenException('Không có quyền quản lý chuỗi');
  const branches = await prisma.store.findMany({
    where: { parentStoreId: homeStoreId, isActive: true },
    select: { id: true, name: true, address: true, phone: true },
    orderBy: { createdAt: 'asc' },
  });
  return [home, ...branches];
}
