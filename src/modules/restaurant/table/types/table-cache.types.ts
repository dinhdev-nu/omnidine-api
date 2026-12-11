import type { JsonSerialized } from 'src/common/types/json-serialized.type';
import type { TableReadModel } from '../schemas/table.schema';

export type CachedTable = JsonSerialized<TableReadModel>;
export type TableLookup = TableReadModel | CachedTable;
