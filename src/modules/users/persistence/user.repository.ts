import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { User } from './user.schema';
import type { UserCredentialsRecord, UserRecord } from './user.schema';

@Injectable()
export class UserRepository implements OnModuleInit {
  constructor(@InjectModel(User.name) private readonly users: Model<User>) {}

  async onModuleInit(): Promise<void> {
    await this.users.init();
  }

  async findByEmail(email: string, session?: ClientSession): Promise<UserRecord | null> {
    return this.users
      .findOne({ email })
      .session(session ?? null)
      .lean<UserRecord>()
      .exec();
  }

  async findById(id: Types.ObjectId, session?: ClientSession): Promise<UserRecord | null> {
    return this.users
      .findById(id)
      .session(session ?? null)
      .lean<UserRecord>()
      .exec();
  }

  async findByIds(ids: readonly Types.ObjectId[], session?: ClientSession): Promise<UserRecord[]> {
    return this.users
      .find({ _id: { $in: ids } })
      .session(session ?? null)
      .lean<UserRecord[]>()
      .exec();
  }

  async findCredentialsByEmail(email: string): Promise<UserCredentialsRecord | null> {
    return this.users
      .findOne({ email })
      .select('+password_hash')
      .lean<UserCredentialsRecord>()
      .exec();
  }

  async findCredentialsById(id: Types.ObjectId): Promise<UserCredentialsRecord | null> {
    return this.users.findById(id).select('+password_hash').lean<UserCredentialsRecord>().exec();
  }

  async createPending(input: {
    email: string;
    passwordHash: string;
    fullName: string;
  }): Promise<UserRecord> {
    const user = await this.users.create({
      email: input.email,
      password_hash: input.passwordHash,
      full_name: input.fullName,
    });
    const record = await this.findById(user._id);
    if (!record) throw new Error('Created user is unavailable.');
    return record;
  }

  async activatePending(id: Types.ObjectId, now: Date): Promise<UserRecord | null> {
    return this.users
      .findOneAndUpdate(
        { _id: id, status: 'pending', email_verified_at: null },
        { $set: { status: 'active', email_verified_at: now } },
        { new: true },
      )
      .lean<UserRecord>()
      .exec();
  }

  async touchForLogin(
    id: Types.ObjectId,
    expectedHash: string,
    now: Date,
    session: ClientSession,
  ): Promise<UserRecord | null> {
    return this.users
      .findOneAndUpdate(
        {
          _id: id,
          status: 'active',
          email_verified_at: { $ne: null },
          password_hash: expectedHash,
        },
        { $set: { last_login_at: now } },
        { new: true, session },
      )
      .lean<UserRecord>()
      .exec();
  }

  async changePasswordIfCurrent(
    id: Types.ObjectId,
    expectedHash: string,
    newHash: string,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.users
      .updateOne(
        {
          _id: id,
          status: 'active',
          email_verified_at: { $ne: null },
          password_hash: expectedHash,
        },
        { $set: { password_hash: newHash } },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }

  async resetPasswordIfEligible(
    id: Types.ObjectId,
    newHash: string,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.users
      .updateOne(
        { _id: id, status: { $in: ['active', 'pending'] } },
        { $set: { password_hash: newHash } },
        { session },
      )
      .exec();
    return result.matchedCount === 1;
  }

  async updateProfile(
    id: Types.ObjectId,
    input: { fullName?: string; phone?: string | null },
  ): Promise<UserRecord | null> {
    const fields: { full_name?: string; phone?: string | null } = {};
    if (input.fullName !== undefined) fields.full_name = input.fullName;
    if (input.phone !== undefined) fields.phone = input.phone;
    return this.users
      .findOneAndUpdate(
        { _id: id, status: 'active' },
        { $set: fields },
        { new: true, runValidators: true },
      )
      .lean<UserRecord>()
      .exec();
  }
}
