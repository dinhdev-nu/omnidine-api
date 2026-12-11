import type { Types } from 'mongoose';

/** The JSON representation of our plain records; never use this on a hydrated document. */
export type JsonSerialized<T> = T extends Date | Types.ObjectId
  ? string
  : T extends readonly unknown[]
    ? { [Index in keyof T]: JsonSerialized<T[Index]> }
    : T extends object
      ? { [Key in keyof T]: JsonSerialized<T[Key]> }
      : T;
