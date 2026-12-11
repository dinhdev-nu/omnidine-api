import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { existsSync, unlinkSync } from 'node:fs';
import { AppConfigService } from 'src/config/config.service';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { CloudinaryStorageService } from 'src/infrastructure/storage/cloudinary-storage.service';
import { ERROR_CODE } from 'src/common/constants/error-code.constant';
import { BadRequestException, TooManyRequestException } from 'src/common/exceptions';
import { UploadResponseDto } from './dto/upload-response.dto';

const RATE_LIMIT_UPLOAD_KEY_PREFIX = 'rate_limit:upload:';
const RATE_LIMIT_UPLOAD_MULTI_KEY_PREFIX = 'rate_limit:upload:multi:';
const RATE_LIMIT_UPLOAD_REPLACE_KEY_PREFIX = 'rate_limit:upload:replace:';
const RATE_LIMIT_UPLOAD_TTL_SECONDS = 3600; // 1 hour in seconds
const RATE_LIMIT_MAX_UPLOADS = 100;
@Injectable()
export class UploadService {
  constructor(
    private readonly config: AppConfigService,
    private readonly storage: CloudinaryStorageService,
    private readonly redisConnection: RedisService,
    private readonly logger: AppLoggerService,
  ) {}

  async upload(file: Express.Multer.File, userId: string): Promise<UploadResponseDto> {
    this.assertEnabled();
    // Rate limit
    const uploadKey = `${RATE_LIMIT_UPLOAD_KEY_PREFIX}${userId}`;
    const currentUploads = await this.redisConnection.client.incr(uploadKey);
    if (currentUploads === 1)
      await this.redisConnection.client.expire(uploadKey, RATE_LIMIT_UPLOAD_TTL_SECONDS);
    if (currentUploads > RATE_LIMIT_MAX_UPLOADS) {
      throw new TooManyRequestException(
        ERROR_CODE.TOO_MANY_REQUESTS,
        'Upload rate limit exceeded. Please try again later.',
      );
    }

    try {
      const result = await this.storage.upload(file.path, {
        resource_type: 'auto',
        folder: 'multi-restaurant-manager/uploads',
      });

      return {
        url: result.secureUrl,
        filename: result.publicId,
        originalname: file.originalname,
        mimetype: file.mimetype,
        size: file.size,
      };
    } catch {
      this.logger.error('Storage upload failed');
      throw new BadRequestException(ERROR_CODE.UPLOAD_ERROR, 'Failed to upload file');
    } finally {
      if (existsSync(file.path)) {
        unlinkSync(file.path);
      }
    }
  }

  async multipleUpload(files: Express.Multer.File[], userId: string): Promise<UploadResponseDto[]> {
    this.assertEnabled();
    // Rate limit for multiple uploads
    const multiUploadKey = `${RATE_LIMIT_UPLOAD_MULTI_KEY_PREFIX}${userId}`;
    const currentMultiUploads = await this.redisConnection.client.incr(multiUploadKey);
    if (currentMultiUploads === 1) {
      await this.redisConnection.client.expire(multiUploadKey, RATE_LIMIT_UPLOAD_TTL_SECONDS);
    }
    if (currentMultiUploads > RATE_LIMIT_MAX_UPLOADS) {
      throw new TooManyRequestException(
        ERROR_CODE.TOO_MANY_REQUESTS,
        'Multiple upload rate limit exceeded. Please try again later.',
      );
    }

    const uploadPromises = files.map((file) => this.upload(file, userId));
    return Promise.allSettled(uploadPromises).then((results) => {
      const successfulUploads = results.filter((result) => result.status === 'fulfilled');
      const failedUploads = results.filter((result) => result.status === 'rejected');
      if (failedUploads.length > 0) {
        throw new BadRequestException(
          ERROR_CODE.UPLOAD_ERROR,
          `${failedUploads.length} out of ${files.length} files failed to upload`,
        );
      }
      return successfulUploads.map((result) => result.value);
    });
  }

  async replaceUpload(
    oldImgUrl: string,
    newFile: Express.Multer.File,
    userId: string,
  ): Promise<UploadResponseDto> {
    this.assertEnabled();
    // Race limit for replace uploads
    const uploadKey = `${RATE_LIMIT_UPLOAD_REPLACE_KEY_PREFIX}${userId}`;
    const currentUploads = await this.redisConnection.client.incr(uploadKey);
    if (currentUploads === 1)
      await this.redisConnection.client.expire(uploadKey, RATE_LIMIT_UPLOAD_TTL_SECONDS);
    if (currentUploads > RATE_LIMIT_MAX_UPLOADS) {
      throw new TooManyRequestException(
        ERROR_CODE.TOO_MANY_REQUESTS,
        'Upload rate limit exceeded. Please try again later.',
      );
    }

    try {
      await this.delete(oldImgUrl);
      return await this.upload(newFile, userId);
    } catch {
      this.logger.error('Storage replacement failed');
      throw new BadRequestException(ERROR_CODE.UPLOAD_ERROR, 'Failed to replace file');
    }
  }

  async delete(imgUrl: string): Promise<void> {
    this.assertEnabled();
    let publicId = imgUrl.split('/').slice(-1)[0].split('.')[0];
    publicId = `multi-restaurant-manager/uploads/${publicId}`;
    try {
      await this.storage.delete(publicId);
    } catch {
      throw new BadRequestException(ERROR_CODE.DELETE_ERROR, 'Failed to delete file');
    }
  }

  private assertEnabled(): void {
    if (!this.config.upload.enabled) {
      throw new ServiceUnavailableException('Image uploads are disabled');
    }
  }
}
