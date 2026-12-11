export const TABLE_STATUSES = ['available', 'occupied'] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];
export const TABLE_LIMITS = { number: 30, name: 100, notes: 2000, capacity: 100 } as const;
