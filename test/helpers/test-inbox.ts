import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { RedisService } from 'src/infrastructure/redis/redis.service';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function findMail(inbox: string, email: string): Promise<string[]> {
  const response = await fetch(
    `${inbox}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    { signal: AbortSignal.timeout(3000) },
  );
  const result: unknown = await response.json();
  if (!isRecord(result) || !Array.isArray(result.messages))
    throw new Error('Expected inbox messages.');
  return result.messages.map((message: unknown) => {
    if (!isRecord(message) || typeof message.ID !== 'string') throw new Error('Expected mail ID.');
    return message.ID;
  });
}

export async function deliveredOtp(inbox: string, email: string): Promise<string> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const [id] = await findMail(inbox, email);
    if (id) {
      const response = await fetch(`${inbox}/api/v1/message/${id}`, {
        signal: AbortSignal.timeout(3000),
      });
      const mail: unknown = await response.json();
      if (!isRecord(mail) || typeof mail.HTML !== 'string') throw new Error('Expected HTML mail.');
      const match = /\b(\d{6})\b/u.exec(mail.HTML);
      if (match?.[1]) return match[1];
    }
    await setTimeout(30);
  }
  throw new Error('Auth email delivery deadline exceeded.');
}

export async function clearTestEmail(
  inbox: string,
  redis: RedisService,
  email: string,
): Promise<void> {
  const ids = await findMail(inbox, email);
  if (ids.length) {
    const response = await fetch(`${inbox}/api/v1/messages`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ IDs: ids }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('Failed to clear test messages.');
  }
  const digest = createHash('sha256').update(email).digest('hex');
  for (const purpose of ['email_verification', 'password_reset']) {
    const prefix = `omnidine:test:auth:${purpose}:`;
    const challengeId = await redis.client.get(`${prefix}current:${digest}`);
    if (challengeId) {
      const raw = await redis.client.get(`${prefix}challenge:${challengeId}`);
      if (raw) {
        const challenge: unknown = JSON.parse(raw);
        if (isRecord(challenge) && typeof challenge.sessionKey === 'string')
          await redis.client.del(challenge.sessionKey);
      }
      await redis.client.del(`${prefix}challenge:${challengeId}`);
    }
    await redis.client.del(`${prefix}current:${digest}`, `${prefix}cooldown:${digest}`);
  }
  await redis.client.del(
    `omnidine:throttle:auth:test:send:email:${digest}`,
    `omnidine:throttle:auth:test:login:email:${digest}`,
  );
}
