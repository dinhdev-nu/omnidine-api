import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { UserRepository } from './persistence/user.repository';
import type { UserRecord } from './persistence/user.schema';
import { toUserResponse } from './user-response.mapper';
import type { UserResponse } from './user-response.mapper';
import type { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UsersService {
  constructor(private readonly users: UserRepository) {}
  async getProfile(userId: string): Promise<UserResponse> {
    return this.read(() => this.users.findById(new Types.ObjectId(userId)));
  }
  async updateProfile(userId: string, dto: UpdateProfileDto): Promise<UserResponse> {
    if (dto.full_name === undefined && dto.phone === undefined)
      throw new ApiException(
        400,
        ERROR_CODES.VALIDATION,
        'At least one profile field is required.',
      );
    return this.read(() =>
      this.users.updateProfile(new Types.ObjectId(userId), {
        fullName: dto.full_name,
        phone: dto.phone,
      }),
    );
  }
  private async read(operation: () => Promise<UserRecord | null>): Promise<UserResponse> {
    let user: UserRecord | null;
    try {
      user = await operation();
    } catch {
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Profile service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
    if (!user) throw new ApiException(404, ERROR_CODES.NOT_FOUND, 'User profile not found.');
    return toUserResponse(user);
  }
}
