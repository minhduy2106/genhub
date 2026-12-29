import {
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import Redis from 'ioredis';
import { setTimeout } from 'timers/promises';

const COMMAND_TIMEOUT_MS = 3000;

@Injectable()
export class RedisService implements OnModuleDestroy {
  private client: Redis;

  constructor() {
    this.client = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    this.client.on('error', (err) => console.error('Redis client error:', err));
  }

  // ioredis queues commands while Redis is away, so the request would hang.
  // Only emailed codes use Redis: selling goes on without it.
  private async answer<T>(command: Promise<T>): Promise<T> {
    try {
      return await Promise.race([
        command,
        setTimeout(COMMAND_TIMEOUT_MS, undefined, { ref: false }).then(() => {
          throw new Error('Redis timeout');
        }),
      ]);
    } catch (error) {
      console.error('Redis command failed:', error);
      throw new ServiceUnavailableException(
        'Chức năng gửi mã xác nhận đang gián đoạn. Vui lòng thử lại sau ít phút.',
      );
    }
  }

  async del(key: string): Promise<void> {
    await this.answer(this.client.del(key));
  }

  // Counts first and returns the total, so parallel requests cannot all pass a
  // limit. NX keeps the window fixed: refused requests do not extend it.
  async hit(key: string, ttlSeconds: number): Promise<number> {
    const results = await this.answer(
      this.client.multi().incr(key).expire(key, ttlSeconds, 'NX').exec(),
    );
    return Number(results?.[0][1]);
  }

  async setOtp(key: string, code: string, ttlSeconds: number): Promise<void> {
    await this.answer(
      this.client
        .multi()
        .setex(key, ttlSeconds, code)
        .del(`${key}:tries`)
        .exec(),
    );
  }

  // Counts the try before comparing, so parallel guesses cannot exceed maxTries.
  async verifyOtp(
    key: string,
    code: string,
    maxTries: number,
    ttlSeconds: number,
  ): Promise<boolean> {
    const results = await this.answer(
      this.client
        .multi()
        .get(key)
        .incr(`${key}:tries`)
        .expire(`${key}:tries`, ttlSeconds)
        .exec(),
    );
    const storedCode = results?.[0][1] as string | null | undefined;
    const tries = Number(results?.[1][1]);

    return !!storedCode && storedCode === code && tries <= maxTries;
  }

  async delByPattern(pattern: string): Promise<void> {
    const keys: string[] = [];
    let cursor = '0';
    do {
      const [nextCursor, batch] = await this.client.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        100,
      );
      cursor = nextCursor;
      keys.push(...batch);
    } while (cursor !== '0');
    if (keys.length > 0) {
      await this.client.del(...keys);
    }
  }

  onModuleDestroy() {
    this.client.disconnect();
  }
}
