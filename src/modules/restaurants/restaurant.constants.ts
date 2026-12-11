export const PLATFORM_STATUSES = ['active', 'suspended'] as const;
export type PlatformStatus = (typeof PLATFORM_STATUSES)[number];

export const RESTAURANT_LIMITS = {
  name: 150,
  slugMin: 3,
  slugMax: 80,
  address: 300,
  city: 100,
  phone: 30,
  description: 2000,
} as const;

export const RESTAURANT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
