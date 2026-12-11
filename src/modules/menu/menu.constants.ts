export const MENU_LIMITS = {
  categoryName: 120,
  itemName: 150,
  description: 2000,
  query: 100,
  sortOrder: 99999,
} as const;

export const MENU_ARCHIVED_FILTERS = ['exclude', 'only', 'all'] as const;
export type MenuArchivedFilter = (typeof MENU_ARCHIVED_FILTERS)[number];
