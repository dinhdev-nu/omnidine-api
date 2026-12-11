import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import { SYSTEM_ROLES, USER_STATUSES, USER_PROFILE_LIMITS } from '../user.constants';
import type { SystemRole, UserStatus } from '../user.constants';

@Schema({
  collection: 'users',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: false,
  strict: 'throw',
})
export class User {
  declare _id: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, lowercase: true, maxlength: 254 })
  declare email: string;

  @Prop({ type: String, required: true, select: false })
  declare password_hash: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    validate: {
      validator: (value: unknown): boolean =>
        hasCodePointLength(value, 1, USER_PROFILE_LIMITS.fullName),
      message: 'Invalid full name length.',
    },
  })
  declare full_name: string;

  @Prop({
    type: String,
    default: null,
    validate: {
      validator: (value: unknown): boolean =>
        value === null || hasCodePointLength(value, 0, USER_PROFILE_LIMITS.phone),
      message: 'Invalid phone length.',
    },
  })
  declare phone: string | null;

  @Prop({ type: String, required: true, enum: SYSTEM_ROLES, default: 'user' })
  declare system_role: SystemRole;

  @Prop({ type: String, required: true, enum: USER_STATUSES, default: 'pending' })
  declare status: UserStatus;

  @Prop({ type: Date, default: null })
  declare email_verified_at: Date | null;

  @Prop({ type: Date, default: null })
  declare last_login_at: Date | null;

  @Prop({ type: String, default: null, maxlength: 2000 })
  declare status_reason: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: User.name, default: null })
  declare status_changed_by_user_id: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  declare status_changed_at: Date | null;

  declare created_at: Date;
  declare updated_at: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.index({ email: 1 }, { unique: true });
UserSchema.index({ status: 1, created_at: -1, _id: -1 });

export type UserRecord = Omit<User, 'password_hash'>;
export type UserCredentialsRecord = User;
