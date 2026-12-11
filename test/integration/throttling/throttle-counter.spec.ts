import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type Redis from 'ioredis';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { ThrottleCounterStore } from 'src/infrastructure/throttling/throttle-counter.store';
import {
  assertRedisInstance,
  createRedisClient,
  loadLocalEnvironment,
} from '../../../scripts/local-environment';

describe('atomic throttle counters on the dedicated test Redis', () => {
  let client: Redis;
  let store: ThrottleCounterStore;
  const keys: string[] = [];

  beforeAll(async () => {
    const envFile = process.env.OMNIDINE_ENV_FILE;
    if (process.env.OMNIDINE_PROFILE !== 'test' || !envFile) {
      throw new Error('Throttle integration requires the explicit local test profile.');
    }
    const environment = await loadLocalEnvironment({
      profile: 'test',
      envFile,
    });
    client = createRedisClient(environment);
    await client.connect();
    await assertRedisInstance(client, environment);
    const module = await Test.createTestingModule({
      providers: [ThrottleCounterStore, { provide: RedisService, useValue: { client } }],
    }).compile();
    store = module.get(ThrottleCounterStore);
  });

  afterAll(async () => {
    if (!client) return;
    try {
      if (keys.length > 0) await client.del(...keys);
    } finally {
      client.disconnect();
    }
  });

  function key(): string {
    const value = randomUUID();
    const counter = `omnidine:throttle:integration:${value}`;
    keys.push(counter, `${counter}:block`);
    return value;
  }

  it('counts simultaneous hits once each and sets an expiry in the same atomic operation', async () => {
    const tracker = key();
    const results = await Promise.all(
      Array.from({ length: 32 }, () => store.increment(tracker, 5_000, 10, 0, 'integration')),
    );
    expect(results.map((result) => result.totalHits).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 32 }, (_, index) => index + 1),
    );
    expect(results.filter((result) => result.isBlocked)).toHaveLength(22);
    expect(await client.pttl(`omnidine:throttle:integration:${tracker}`)).toBeGreaterThan(0);
  });

  it('keeps an existing block without incrementing or extending it on subsequent denied hits', async () => {
    const tracker = key();
    await store.increment(tracker, 5_000, 2, 3_000, 'integration');
    await store.increment(tracker, 5_000, 2, 3_000, 'integration');
    const firstDenied = await store.increment(tracker, 5_000, 2, 3_000, 'integration');
    expect(firstDenied.isBlocked).toBe(true);
    const counter = `omnidine:throttle:integration:${tracker}`;
    const previousTtl = await client.pttl(`${counter}:block`);
    const denied = await Promise.all(
      Array.from({ length: 8 }, () => store.increment(tracker, 5_000, 2, 3_000, 'integration')),
    );
    expect(denied.every((result) => result.isBlocked && result.timeToBlockExpire > 0)).toBe(true);
    expect(await client.get(counter)).toBe('3');
    expect(await client.pttl(`${counter}:block`)).toBeLessThanOrEqual(previousTtl);
  });
});
