import { Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import type { Server } from 'http';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { HealthController } from './health.controller';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { AuthModule } from './modules/auth/auth.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { ProductsModule } from './modules/products/products.module';
import { OrdersModule } from './modules/orders/orders.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { CustomersModule } from './modules/customers/customers.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { ShiftsModule } from './modules/shifts/shifts.module';
import { ReportsModule } from './modules/reports/reports.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60000, limit: 300 }],
      errorMessage: 'Quá nhiều yêu cầu. Vui lòng thử lại sau 1 phút',
    }),
    PrismaModule,
    RedisModule,
    AuthModule,
    CategoriesModule,
    ProductsModule,
    OrdersModule,
    InventoryModule,
    CustomersModule,
    SuppliersModule,
    ShiftsModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements OnModuleDestroy {
  constructor(private adapterHost: HttpAdapterHost) {}

  // Nest disconnects Prisma and Redis before it closes the HTTP server, which
  // would break running requests. This module is destroyed first, so wait here.
  async onModuleDestroy() {
    const { httpAdapter } = this.adapterHost;
    const server = httpAdapter.getHttpServer() as Server;
    // close() drops only connections idle right now. One that is busy now would
    // stay open after its reply and outlast the 10 seconds of docker stop.
    const timer = setInterval(() => server.closeIdleConnections(), 100);
    await httpAdapter.close();
    clearInterval(timer);
  }
}
