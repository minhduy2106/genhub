import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { getJwtSecret } from './jwt.config';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: getJwtSecret(),
      passReqToCallback: true,
    });
  }

  async validate(
    req: { headers: Record<string, string | string[] | undefined> },
    payload: JwtPayload & { type?: string },
  ): Promise<JwtPayload> {
    // Refresh tokens are signed with the same secret but live 30 days.
    if (payload.type === 'refresh') {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null, isActive: true },
      include: {
        store: { select: { parentStoreId: true, isActive: true } },
        role: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
      },
    });
    if (!user || !user.store.isActive) throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
    const isRootOwner =
      user.isOwner && user.role.slug === 'owner' && user.store.parentStoreId === null;
    const requestedBranchId = req.headers['x-branch-id'];
    const branchId = Array.isArray(requestedBranchId)
      ? requestedBranchId[0]
      : requestedBranchId;
    let activeStoreId = user.storeId;
    if (branchId && branchId !== user.storeId) {
      if (!isRootOwner) {
        throw new ForbiddenException('Không được truy cập chi nhánh');
      }
      const branch = await this.prisma.store.findFirst({
        where: {
          id: branchId,
          parentStoreId: user.storeId,
          isActive: true,
        },
        select: { id: true },
      });
      if (!branch) throw new ForbiddenException('Chi nhánh không hợp lệ');
      activeStoreId = branch.id;
    }
    return {
      sub: user.id,
      storeId: activeStoreId,
      homeStoreId: user.storeId,
      role: user.role.slug,
      permissions: user.role.permissions.map((rp) => rp.permission.slug),
      fullName: user.fullName,
      email: user.email ?? undefined,
      isOwner: user.isOwner && user.role.slug === 'owner',
    };
  }
}
