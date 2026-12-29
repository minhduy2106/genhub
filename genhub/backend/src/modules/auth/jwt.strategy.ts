import { Injectable, UnauthorizedException } from '@nestjs/common';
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
    });
  }

  async validate(payload: JwtPayload & { type?: string }): Promise<JwtPayload> {
    // Refresh tokens are signed with the same secret but live 30 days.
    if (payload.type === 'refresh') {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: payload.sub, deletedAt: null, isActive: true },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
      },
    });
    if (!user) throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
    return {
      sub: user.id,
      storeId: user.storeId,
      role: user.role.slug,
      permissions: user.role.permissions.map((rp) => rp.permission.slug),
      fullName: user.fullName,
      email: user.email ?? undefined,
    };
  }
}
