import { applyDecorators, SetMetadata } from '@nestjs/common';

export function ThrottleCustom(
  name: string,
  options: { ttl: number; limit: number; blockDuration?: number },
): ClassDecorator & MethodDecorator {
  return applyDecorators(
    SetMetadata('APP:THROTTLER:CUSTOM:NAME', name),
    SetMetadata('APP:THROTTLER:CUSTOM:LIMIT', options.limit),
    SetMetadata('APP:THROTTLER:CUSTOM:TTL', options.ttl),
    SetMetadata('APP:THROTTLER:CUSTOM:BLOCK_DURATION', options.blockDuration ?? 0),
  );
}
