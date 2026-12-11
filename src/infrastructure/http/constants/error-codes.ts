export const ERROR_CODES = {
  VALIDATION: 'VALIDATION_001',
  INVALID_ID: 'VALIDATION_002',
  UNAUTHORIZED: 'AUTH_001',
  FORBIDDEN: 'AUTH_002',
  TOKEN_EXPIRED: 'AUTH_003',
  ACCOUNT_STATUS: 'AUTH_004',
  INVALID_TOKEN: 'AUTH_005',
  INVALID_CREDENTIALS: 'AUTH_006',
  NOT_FOUND: 'RESOURCE_001',
  CONFLICT: 'CONFLICT_001',
  RATE_LIMITED: 'RATELIMIT_001',
  INTERNAL: 'INTERNAL_001',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export function isErrorCode(value: unknown): value is ErrorCode {
  return Object.values(ERROR_CODES).some((code) => code === value);
}
