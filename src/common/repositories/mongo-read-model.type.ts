import type { Types } from 'mongoose';

/** A lean query result: stored fields and Mongo metadata, without document methods. */
export type MongoReadModel<T> = T & {
  _id: Types.ObjectId;
  __v?: number;
};
