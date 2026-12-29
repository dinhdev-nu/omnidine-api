import { applyDecorators, SetMetadata } from '@nestjs/common';
import type { IThrottlerConfig } from 'src/config/throttling.config';

export type QuotaValue = number | keyof IThrottlerConfig;

export function ThrottleCustom(
  name: string,
  options: { ttl: QuotaValue; limit: QuotaValue; blockDuration?: number },
): ClassDecorator & MethodDecorator {
  return applyDecorators(
    SetMetadata('APP:THROTTLER:CUSTOM:NAME', name),
    SetMetadata('APP:THROTTLER:CUSTOM:LIMIT', options.limit),
    SetMetadata('APP:THROTTLER:CUSTOM:TTL', options.ttl),
    SetMetadata('APP:THROTTLER:CUSTOM:BLOCK_DURATION', options.blockDuration ?? 0),
  );
}
