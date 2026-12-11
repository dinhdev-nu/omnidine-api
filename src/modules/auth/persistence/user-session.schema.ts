import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';

@Schema({
  collection: 'user_sessions',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: false,
  strict: 'throw',
})
export class UserSession {
  declare _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  declare user_id: Types.ObjectId;

  @Prop({ type: String, required: true, select: false })
  declare token_hash: string;

  @Prop({ type: Date, required: true })
  declare expires_at: Date;

  @Prop({ type: Boolean, required: true, default: false })
  declare is_revoked: boolean;

  declare created_at: Date;
  declare updated_at: Date;
}

export const UserSessionSchema = SchemaFactory.createForClass(UserSession);

UserSessionSchema.index({ token_hash: 1 }, { unique: true });
UserSessionSchema.index({ user_id: 1, is_revoked: 1 });
UserSessionSchema.index({ expires_at: 1 }, { expireAfterSeconds: 0 });

export type UserSessionRecord = Omit<UserSession, 'token_hash'>;
