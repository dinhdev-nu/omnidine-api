import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { UserSession } from './user-session.schema';
import type { UserSessionRecord } from './user-session.schema';

@Injectable()
export class UserSessionRepository implements OnModuleInit {
  constructor(@InjectModel(UserSession.name) private readonly sessions: Model<UserSession>) {}

  async onModuleInit(): Promise<void> {
    await this.sessions.init();
  }

  async create(
    input: { id: Types.ObjectId; userId: Types.ObjectId; tokenHash: string; expiresAt: Date },
    session: ClientSession,
  ): Promise<void> {
    await this.sessions.create(
      [
        {
          _id: input.id,
          user_id: input.userId,
          token_hash: input.tokenHash,
          expires_at: input.expiresAt,
        },
      ],
      { session },
    );
  }

  async findById(id: Types.ObjectId, session?: ClientSession): Promise<UserSessionRecord | null> {
    return this.sessions
      .findById(id)
      .session(session ?? null)
      .lean<UserSessionRecord>()
      .exec();
  }

  async findActiveById(
    id: Types.ObjectId,
    userId: Types.ObjectId,
    now: Date,
    session?: ClientSession,
  ): Promise<UserSessionRecord | null> {
    return this.sessions
      .findOne({ _id: id, user_id: userId, is_revoked: false, expires_at: { $gt: now } })
      .session(session ?? null)
      .lean<UserSessionRecord>()
      .exec();
  }

  async rotate(
    id: Types.ObjectId,
    userId: Types.ObjectId,
    expectedHash: string,
    newHash: string,
    now: Date,
  ): Promise<UserSessionRecord | null> {
    return this.sessions
      .findOneAndUpdate(
        {
          _id: id,
          user_id: userId,
          is_revoked: false,
          expires_at: { $gt: now },
          token_hash: expectedHash,
        },
        { $set: { token_hash: newHash } },
        { new: true },
      )
      .lean<UserSessionRecord>()
      .exec();
  }

  async revoke(id: Types.ObjectId, userId: Types.ObjectId): Promise<void> {
    await this.sessions
      .updateOne({ _id: id, user_id: userId, is_revoked: false }, { $set: { is_revoked: true } })
      .exec();
  }

  async revokeAll(userId: Types.ObjectId, session: ClientSession): Promise<number> {
    const result = await this.sessions
      .updateMany(
        { user_id: userId, is_revoked: false },
        { $set: { is_revoked: true } },
        { session },
      )
      .exec();
    return result.modifiedCount;
  }
}
