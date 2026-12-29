import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { setTimeout } from 'timers/promises';
import { Public } from './common/decorators/public.decorator';
import { PrismaService } from './prisma/prisma.service';

const DB_TIMEOUT_MS = 3000;

@Controller('health')
export class HealthController {
  constructor(private prisma: PrismaService) {}

  @Public()
  @Get()
  async check() {
    try {
      // A frozen database never answers, so the query alone could hang forever.
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        setTimeout(DB_TIMEOUT_MS, undefined, { ref: false }).then(() => {
          throw new Error('Database timeout');
        }),
      ]);
    } catch {
      throw new ServiceUnavailableException('Không kết nối được cơ sở dữ liệu');
    }
    return { status: 'ok' };
  }
}
