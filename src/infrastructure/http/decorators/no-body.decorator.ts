import { SetMetadata } from '@nestjs/common';

export const NO_BODY_KEY = 'omnidine:no-body';

// Archive operations take no body. Cancelling an order item with DELETE still requires one.
export const NoBody = () => SetMetadata(NO_BODY_KEY, true);
