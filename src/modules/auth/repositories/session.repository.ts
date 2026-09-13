import { BaseRepository, IBaseRepository } from "src/common/repositories/base.repository";
import { UserSession, UserSessionReadModel } from "../schemas/user-session.schema";
import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";

export interface ISessionRepository extends IBaseRepository<UserSession> {
    findSessionByTokenHash(token_hash: string): Promise<UserSessionReadModel | null>;
    updateSessionLogoutByTokenHash(token_hash: string): Promise<UserSessionReadModel | null>;
    findAllByUserId(user_id: Types.ObjectId): Promise<UserSessionReadModel[]>;
    findActiveSessionByIdAndUserId(session_id: Types.ObjectId, user_id: Types.ObjectId): Promise<UserSessionReadModel | null>;
    updateSessionsLogoutByUserId(user_id: Types.ObjectId): Promise<{ modifiedCount: number }>;
    findSessionsExcludingTokenHash(user_id: Types.ObjectId, token_hash: string): Promise<UserSessionReadModel[]>;
    UpdateSessionsExcludingTokenHash(user_id: Types.ObjectId, token_hash: string): Promise<{ modifiedCount: number }>;
}

@Injectable()
export class SessionRepository 
    extends BaseRepository<UserSession>
    implements ISessionRepository 
{
    constructor(
        @InjectModel(UserSession.name) 
        private readonly sessionModel: Model<UserSession>
    ) {
        super(sessionModel);
    }

    async findSessionsExcludingTokenHash(user_id: Types.ObjectId, token_hash: string): Promise<UserSessionReadModel[]> {
        return this.sessionModel.find({
            user_id,
            token_hash: { $ne: token_hash },
            is_revoked: false,
            expires_at: { $gte: new Date() }
        }).select('+token_hash').lean().exec();
    }
    
    async UpdateSessionsExcludingTokenHash(user_id: Types.ObjectId, token_hash: string): Promise<{ modifiedCount: number }> {
        const result = await this.sessionModel.updateMany(
            {
                user_id,
                token_hash: { $ne: token_hash },
                is_revoked: false,
                expires_at: { $gte: new Date() }
            },
            {
                is_revoked: true
            }
        );
        return { modifiedCount: result.modifiedCount };
    }

    async findSessionByTokenHash(token_hash: string): Promise<UserSessionReadModel | null> {
        return this.sessionModel.findOne({
            token_hash,
            is_revoked: false,
            expires_at: { $gte: new Date() }
        }).lean().exec();
    }

    async updateSessionLogoutByTokenHash(token_hash: string): Promise<UserSessionReadModel | null> {
        return this.sessionModel.findOneAndUpdate(
            { token_hash},
            { is_revoked: true },
            { new: true }
        ).lean().exec();
    }

    async findAllByUserId(user_id: Types.ObjectId): Promise<UserSessionReadModel[]> {
        return this.sessionModel.find(
            { 
                user_id,
                is_revoked: false,
                expires_at: { $gte: new Date() }
            },
        ).select('+token_hash').lean().exec();
    }

    async findActiveSessionByIdAndUserId(
        session_id: Types.ObjectId,
        user_id: Types.ObjectId,
    ): Promise<UserSessionReadModel | null> {
        return this.sessionModel.findOne({
            _id: session_id,
            user_id,
            is_revoked: false,
            expires_at: { $gte: new Date() },
        }).select('+token_hash').lean().exec();
    }


    async updateSessionsLogoutByUserId(user_id: Types.ObjectId): Promise<{ modifiedCount: number }> {
        const result = await this.sessionModel.updateMany(
            { user_id, is_revoked: false, expires_at: { $gte: new Date() } },
            { is_revoked: true }
        );
        return { modifiedCount: result.modifiedCount };
    }
}