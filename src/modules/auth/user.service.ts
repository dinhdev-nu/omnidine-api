import { RedisService } from 'src/infrastructure/redis/redis.service';
import {
  toUserResponse,
  toUserPreferencesResponse,
} from './mappers/user-response.mapper';
import type { UserResponse } from './types/user-response.types';
import { Inject, Injectable } from "@nestjs/common";
import { Types } from "mongoose";
import { INJECTION_TOKEN } from "src/common/constants/injection-token.constant";
import { IUserRepository } from "./repositories/user.repository";
import { BadRequestException, NotFoundException, TooManyRequestException } from "src/common/exceptions";
import { ERROR_CODE } from "src/common/constants/error-code.constant";
import { UpdateUserPreferencesDTO, UpdateUserProfileDTO } from "./dto/user.dto";


const RATE_LIMIT_PROFILE_UPDATE = "ratelimit:profile:update:"
const RATE_LIMIT_AVATAR_UPLOAD = "ratelimit:avatar:upload:"
const RATE_LIMIT_AVATAR_UPLOAD_TTL_SECONDS = 3600

@Injectable()
export class UserService {

    constructor(
        @Inject(INJECTION_TOKEN.USER_REPOSITORY)
        private readonly userRepository: IUserRepository,

        private readonly redisConnection: RedisService
    ) {}

    async getUserProfile(userId: Types.ObjectId): Promise<UserResponse> {
        const user = await this.userRepository.getUserProfileById(userId);
        if (!user || user.status === 'banned') {
            throw new NotFoundException(
                ERROR_CODE.USER_NOT_FOUND,
                'Người dùng không tồn tại hoặc đã bị cấm'
            );
        }

        return toUserResponse(user);
    }

    async updateAvatar(userId: Types.ObjectId, avatarUrl: string): Promise<boolean> {
        const icr = await this.redisConnection.client.incr(`${RATE_LIMIT_AVATAR_UPLOAD}${userId.toString()}`);
        if (icr === 1) await this.redisConnection.client.expire(`${RATE_LIMIT_AVATAR_UPLOAD}${userId.toString()}`, RATE_LIMIT_AVATAR_UPLOAD_TTL_SECONDS); // Reset sau 60s
        if (icr > 5) {
            throw new TooManyRequestException(
                ERROR_CODE.TOO_MANY_REQUESTS,
                'Bạn đã thực hiện quá nhiều yêu cầu tải lên avatar. Vui lòng thử lại sau.'
            );
        }

        // Cập nhật avatar
        const updatedUser = await this.userRepository.updateUserProfile(userId, {
            avatar_url: avatarUrl
        });
        return !!updatedUser;
    }

    async updateUserProfile(userId: Types.ObjectId, dto: UpdateUserProfileDTO) {

        // Rate limit
        const rateLimitKey = `${RATE_LIMIT_PROFILE_UPDATE}${userId.toString()}`;
        const count = await this.redisConnection.client.incr(rateLimitKey);
        if (count === 1) await this.redisConnection.client.expire(rateLimitKey, 300); // Reset sau 60s
        if (count > 10){
            throw new TooManyRequestException(
                ERROR_CODE.TOO_MANY_REQUESTS,
                'Bạn đã thực hiện quá nhiều yêu cầu cập nhật hồ sơ. Vui lòng thử lại sau.'
            )
        }

        const nextDateOfBirth = dto.date_of_birth ? new Date(dto.date_of_birth) : undefined;
        if (nextDateOfBirth && nextDateOfBirth > new Date()) {
            throw new BadRequestException(
                ERROR_CODE.INVALID_INPUT_ERROR,
                'Ngày sinh không được phép trong tương lai'
            );
        }

        const updatedUser = await this.userRepository.updateUserProfile(userId, {
            ...dto,
            date_of_birth: nextDateOfBirth,
        });

        if (!updatedUser) {
            throw new NotFoundException(ERROR_CODE.USER_NOT_FOUND, 'Người dùng không tồn tại');
        }

        return {
            updated: true,
            user: toUserResponse(updatedUser)
        };
    }

    async updateUserPreferences(userId: Types.ObjectId, dto: UpdateUserPreferencesDTO) {
        const hasPayload = dto.language !== undefined
            || dto.theme !== undefined
            || dto.notifications?.email !== undefined
            || dto.notifications?.phone !== undefined
            || dto.notifications?.push !== undefined;

        if (!hasPayload) {
            throw new BadRequestException(
                ERROR_CODE.INVALID_INPUT_ERROR,
                'Phải có ít nhất một trường preferences để cập nhật'
            );
        }

        const user = await this.userRepository.updateUserPreferences(userId, dto as unknown as Partial<Record<string, unknown>>);
        if (!user) {
            throw new NotFoundException(ERROR_CODE.USER_NOT_FOUND, 'Người dùng không tồn tại');
        }

        return {
            updated: true,
            preferences: toUserPreferencesResponse(user.preferences)
        };
    }
}