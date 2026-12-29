import { RedisService } from './redis.service';

// Needs a real Redis, because the point is that parallel tries are counted atomically:
// REDIS_URL=redis://localhost:6379 npx jest redis.service
const describeWithRedis = process.env.REDIS_URL ? describe : describe.skip;

describeWithRedis('RedisService OTP', () => {
  const key = `test:otp:${Date.now()}`;
  let redis: RedisService;
  const tryCode = (code: string) => redis.verifyOtp(key, code, 5, 60);

  beforeAll(() => {
    redis = new RedisService();
  });

  afterAll(async () => {
    await redis.delByPattern(`${key}*`);
    redis.onModuleDestroy();
  });

  it('khóa mã sau 5 lần sai song song, mã mới dùng lại được', async () => {
    await redis.setOtp(key, '123456', 60);
    await Promise.all(Array.from({ length: 5 }, () => tryCode('000000')));
    expect(await tryCode('123456')).toBe(false);

    await redis.setOtp(key, '654321', 60);
    expect(await tryCode('123456')).toBe(false);
    expect(await tryCode('654321')).toBe(true);
  });

  it('đếm đủ các yêu cầu song song', async () => {
    const counts = await Promise.all(
      Array.from({ length: 20 }, () => redis.hit(`${key}:hits`, 60)),
    );
    expect(counts.filter((count) => count <= 5)).toHaveLength(5);
  });
});
