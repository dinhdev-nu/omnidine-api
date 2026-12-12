import { createHash } from 'node:crypto';
import type { RedisService } from 'src/infrastructure/redis/redis.service';

// Serialized suites share one loopback IP. Only reset its counters between scenarios.
export async function clearLoopbackQuotas(redis: RedisService): Promise<void> {
  const windows = ['global', 'auth-send', 'auth-login', 'public-order'];
  const keys = windows.flatMap((name) => {
    const scope = name === 'public-order' ? 'PublicOrdersController:create:public-order' : name;
    const digest = createHash('sha256').update(`${scope}:ip:127.0.0.1`).digest('hex');
    const key = `omnidine:throttle:${name}:${digest}`;
    return [key, `${key}:block`];
  });
  await redis.client.del(...keys);
}
