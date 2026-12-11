import type { JsonSerialized } from 'src/common/types/json-serialized.type';
import type { StaffReadModel } from '../schemas/staff.schema';

export type CachedStaff = JsonSerialized<StaffReadModel>;
export type StaffLookup = StaffReadModel | CachedStaff;
