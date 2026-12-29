import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery } from 'mongoose';
import type { TableStatus } from '../table.constants';
import { Table } from './table.schema';
import type { TableRecord } from './table.schema';

export interface TableMetadata {
  table_number?: string;
  name?: string | null;
  capacity?: number;
  notes?: string | null;
}

@Injectable()
export class TableRepository implements OnModuleInit {
  constructor(@InjectModel(Table.name) private readonly tables: Model<Table>) {}

  async onModuleInit(): Promise<void> {
    await this.tables.init();
  }

  async findInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<TableRecord | null> {
    return this.tables
      .findOne({ _id: id, restaurant_id: restaurantId })
      .session(session ?? null)
      .lean<TableRecord>()
      .exec();
  }

  async restaurantForQr(qrCode: string): Promise<Types.ObjectId | undefined> {
    const table = await this.tables
      .findOne({ qr_code: qrCode }, { restaurant_id: 1, _id: 0 })
      .lean<Pick<TableRecord, 'restaurant_id'>>()
      .exec();
    return table?.restaurant_id;
  }

  async findByQr(qrCode: string, session?: ClientSession): Promise<TableRecord | null> {
    return this.tables
      .findOne({ qr_code: qrCode })
      .session(session ?? null)
      .lean<TableRecord>()
      .exec();
  }

  async listInRestaurant(
    restaurantId: Types.ObjectId,
    query: { page: number; limit: number; is_active?: boolean; status?: TableStatus },
  ): Promise<{ records: TableRecord[]; total: number }> {
    const filter: FilterQuery<Table> = { restaurant_id: restaurantId };
    if (query.is_active !== undefined) filter.is_active = query.is_active;
    if (query.status !== undefined) filter.status = query.status;
    const total = await this.tables.countDocuments(filter).exec();
    const skip = (query.page - 1) * query.limit;
    if (skip >= total) return { records: [], total };
    const records = await this.tables
      .find(filter)
      .sort({ created_at: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean<TableRecord[]>()
      .exec();
    return { records, total };
  }

  async listActiveInRestaurant(restaurantId: Types.ObjectId): Promise<TableRecord[]> {
    return this.tables
      .find({ restaurant_id: restaurantId, is_active: true })
      .sort({ table_number: 1, _id: 1 })
      .lean<TableRecord[]>()
      .exec();
  }

  async create(
    input: {
      restaurantId: Types.ObjectId;
      tableNumber: string;
      capacity: number;
      name?: string | null;
      notes?: string | null;
      qrCode: string;
    },
    session: ClientSession,
  ): Promise<TableRecord> {
    const [table] = await this.tables.create(
      [
        {
          restaurant_id: input.restaurantId,
          table_number: input.tableNumber,
          capacity: input.capacity,
          name: input.name,
          notes: input.notes,
          qr_code: input.qrCode,
        },
      ],
      { session },
    );
    if (!table) throw new Error('Created table is unavailable.');
    return table.toObject<TableRecord>();
  }

  async patchMetadata(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    input: TableMetadata,
    session: ClientSession,
  ): Promise<TableRecord | null> {
    const fields: TableMetadata = {};
    if (input.table_number !== undefined) fields.table_number = input.table_number;
    if (input.name !== undefined) fields.name = input.name;
    if (input.capacity !== undefined) fields.capacity = input.capacity;
    if (input.notes !== undefined) fields.notes = input.notes;
    return this.tables
      .findOneAndUpdate(
        { _id: id, restaurant_id: restaurantId },
        { $set: fields },
        { new: true, session, runValidators: true },
      )
      .lean<TableRecord>()
      .exec();
  }

  async setActiveIfAvailable(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    isActive: boolean,
    session: ClientSession,
  ): Promise<TableRecord | null> {
    return this.tables
      .findOneAndUpdate(
        { _id: id, restaurant_id: restaurantId, status: 'available', active_order_id: null },
        { $set: { is_active: isActive } },
        { new: true, session, runValidators: true },
      )
      .lean<TableRecord>()
      .exec();
  }

  async rotateQrIfMatches(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    expectedQrCode: string,
    newQrCode: string,
    session: ClientSession,
  ): Promise<TableRecord | null> {
    return this.tables
      .findOneAndUpdate(
        { _id: id, restaurant_id: restaurantId, qr_code: expectedQrCode },
        { $set: { qr_code: newQrCode } },
        { new: true, session, runValidators: true },
      )
      .lean<TableRecord>()
      .exec();
  }

  async claimAvailableTable(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.tables
      .updateOne(
        {
          _id: id,
          restaurant_id: restaurantId,
          is_active: true,
          status: 'available',
          active_order_id: null,
        },
        { $set: { status: 'occupied', active_order_id: orderId } },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }

  async releaseForOrder(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.tables
      .updateOne(
        { _id: id, restaurant_id: restaurantId, status: 'occupied', active_order_id: orderId },
        { $set: { status: 'available', active_order_id: null } },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }
}
