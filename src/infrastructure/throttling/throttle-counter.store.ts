import { Injectable } from '@nestjs/common';
import { RedisService } from 'src/infrastructure/redis/redis.service';

export interface ThrottleCounterRecord {
  readonly totalHits: number;
  readonly timeToExpire: number;
  readonly isBlocked: boolean;
  readonly timeToBlockExpire: number;
}

function isCounterResult(value: unknown): value is readonly [number, number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every(
      (item: unknown) => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0,
    ) &&
    (value[2] === 0 || value[2] === 1)
  );
}

const INCREMENT_COUNTER = `
local window = KEYS[1]
local block = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local duration = tonumber(ARGV[3])
local block_ttl = redis.call('PTTL', block)
if block_ttl > 0 then
  return { limit + 1, math.max(redis.call('PTTL', window), 0), 1, block_ttl }
end
local hits = redis.call('INCR', window)
local remaining = redis.call('PTTL', window)
if hits == 1 or remaining < 0 then
  redis.call('PEXPIRE', window, ttl)
  remaining = ttl
end
local blocked = 0
block_ttl = 0
if hits > limit then
  blocked = 1
  if duration > 0 and hits == limit + 1 then
    redis.call('SET', block, '1', 'PX', duration, 'NX')
    block_ttl = math.max(redis.call('PTTL', block), 0)
  end
end
return { hits, remaining, blocked, block_ttl }
`;

@Injectable()
export class ThrottleCounterStore {
  constructor(private readonly redis: RedisService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottleCounterRecord> {
    if (
      !Number.isSafeInteger(ttl) ||
      ttl < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      !Number.isSafeInteger(blockDuration) ||
      blockDuration < 0
    )
      throw new Error('Invalid throttle counter configuration.');
    const counterKey = `omnidine:throttle:${throttlerName}:${key}`;
    const result: unknown = await this.redis.client.eval(
      INCREMENT_COUNTER,
      2,
      counterKey,
      `${counterKey}:block`,
      ttl,
      limit,
      blockDuration,
    );
    if (!isCounterResult(result)) throw new Error('Invalid throttle counter response.');
    const [hits, windowTtl, blocked, blockTtl] = result;
    return {
      totalHits: hits,
      timeToExpire: Math.max(1, Math.ceil(windowTtl / 1000)),
      isBlocked: blocked === 1,
      timeToBlockExpire: Math.ceil(blockTtl / 1000),
    };
  }
}
