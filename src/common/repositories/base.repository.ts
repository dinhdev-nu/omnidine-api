import type { MongoReadModel } from './mongo-read-model.type';
import { ClientSession, HydratedDocument, FilterQuery, Model, UpdateQuery } from "mongoose";
import { Types } from "mongoose";

export interface IBaseRepository<T> {
    findAll(filter?: FilterQuery<T>): Promise<MongoReadModel<T>[]>;
    findById(id: Types.ObjectId): Promise<MongoReadModel<T> | null>;
    findOne(filter: FilterQuery<T>): Promise<MongoReadModel<T> | null>;
    findByIdAndUpdate(id: Types.ObjectId, data: UpdateQuery<T>, session?: ClientSession): Promise<MongoReadModel<T> | null>;
    create(data: Partial<T>, session?: ClientSession): Promise<HydratedDocument<T>>;
    update(id: Types.ObjectId, data: UpdateQuery<T>, session?: ClientSession): Promise<MongoReadModel<T> | null>;
    delete(id: Types.ObjectId, session?: ClientSession): Promise<boolean>;
    count(filter?: FilterQuery<T>): Promise<number>;
}

export abstract class BaseRepository<T> implements IBaseRepository<T> {
    constructor(protected readonly model: Model<T>){}

    async findAll(filter: FilterQuery<T> = {}): Promise<MongoReadModel<T>[]> {
        return this.model.find(filter).lean<MongoReadModel<T>[]>().exec();
    }

    async findById(id: Types.ObjectId): Promise<MongoReadModel<T> | null> {
        return this.model.findById(id).lean<MongoReadModel<T> | null>().exec();
    }

    async findOne(filter: FilterQuery<T>): Promise<MongoReadModel<T> | null> {
        return this.model.findOne(filter).lean<MongoReadModel<T> | null>().exec();
    }

    async findByIdAndUpdate(id: Types.ObjectId, data: UpdateQuery<T>, session?: ClientSession): Promise<MongoReadModel<T> | null> {
        return this.model.findByIdAndUpdate(id, data, { new: true, session }).lean<MongoReadModel<T> | null>().exec();
    }

    async create(data: Partial<T>, session?: ClientSession): Promise<HydratedDocument<T>> {
        const doc = new this.model(data);
        // Mongoose's generic constructor cannot infer T here; save returns a hydrated document.
        return doc.save({ session }) as Promise<HydratedDocument<T>>;
    }

    async update(id: Types.ObjectId, data: UpdateQuery<T>, session?: ClientSession): Promise<MongoReadModel<T> | null> {
        return this.model.findByIdAndUpdate(
            id,
            data,
            { new: true, session }
        ).lean<MongoReadModel<T> | null>()
        .exec();
    }

    async delete(id: Types.ObjectId, session?: ClientSession): Promise<boolean> {
        const result = await this.model.findByIdAndDelete(id, { session }).exec()
        return result !== null;
    }

    async count(filter: FilterQuery<T> = {}): Promise<number> {
        return this.model.countDocuments(filter).exec();
    }
}
