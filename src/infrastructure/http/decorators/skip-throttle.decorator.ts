import { SetMetadata } from '@nestjs/common';

export const SKIP_THROTTLE_KEY = 'omnidine:skip-throttle';

export const SkipThrottle = () => SetMetadata(SKIP_THROTTLE_KEY, true);
