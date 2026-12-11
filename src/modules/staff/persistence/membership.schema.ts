import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { MEMBERSHIP_STATUSES } from '../membership.constants';
import type { MembershipStatus } from '../membership.constants';

@Schema({
  collection: 'staff',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: '__v',
  strict: 'throw',
})
export class Membership {
  declare _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Restaurant', required: true, immutable: true })
  declare restaurant_id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, immutable: true })
  declare user_id: Types.ObjectId;

  @Prop({ type: String, required: true, enum: MEMBERSHIP_STATUSES, default: 'pending' })
  declare status: MembershipStatus;

  @Prop({ type: Date, required: true })
  declare invited_at: Date;

  @Prop({ type: Date, default: null })
  declare accepted_at: Date | null;

  @Prop({ type: Date, default: null })
  declare responded_at: Date | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  declare status_changed_by_user_id: Types.ObjectId | null;

  declare __v: number;
  declare created_at: Date;
  declare updated_at: Date;
}

export const MembershipSchema = SchemaFactory.createForClass(Membership);

MembershipSchema.index({ restaurant_id: 1, user_id: 1 }, { unique: true });
MembershipSchema.index({ user_id: 1, status: 1, created_at: -1 });
MembershipSchema.index({ restaurant_id: 1, status: 1, created_at: -1 });

export type MembershipRecord = Membership;
