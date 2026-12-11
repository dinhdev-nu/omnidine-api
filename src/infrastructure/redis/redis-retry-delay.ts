// Reconnecting is a background lifecycle concern; request deadlines remain finite separately.
export function redisRetryDelay(attempt: number): number {
  return Math.min(attempt * 200, 1_800) + Math.floor(Math.random() * 200);
}
