import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { CloudinaryStorageService } from 'src/infrastructure/storage/cloudinary-storage.service';
import type { CloudinaryUploadResult } from 'src/infrastructure/storage/cloudinary-storage.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { toMenuItemResponse } from 'src/modules/menu/menu-response.mapper';
import type { MenuItemResponse } from 'src/modules/menu/menu-response.mapper';
import { MenuItemRepository } from 'src/modules/menu/persistence/menu-item.repository';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import type { RestaurantImageRecord } from 'src/modules/restaurants/persistence/restaurant.repository';
import { toRestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import type { RestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import { imageMimeType } from './domain/image-content';

interface ImageFile {
  path: string;
  buffer: Buffer;
  size: number;
  mimetype: string;
}

interface UploadLogContext {
  restaurantId: string;
  resourceId: string;
  correlationId?: string;
}

function unavailable(reason = 'DEPENDENCY_UNAVAILABLE'): ApiException {
  return new ApiException(503, ERROR_CODES.INTERNAL, 'Image upload is unavailable.', { reason });
}

function missing(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Image resource not found.');
}

function changed(): ApiException {
  return new ApiException(409, ERROR_CODES.CONFLICT, 'The image resource changed.', {
    reason: 'IMAGE_CHANGED',
  });
}

function unknownCommit(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return (
    ('errorLabels' in error &&
      Array.isArray(error.errorLabels) &&
      error.errorLabels.includes('UnknownTransactionCommitResult')) ||
    // Driver deadlines can expire after the commit command was sent without adding a label.
    ('name' in error && error.name === 'MongoOperationTimeoutError')
  );
}

@Injectable()
export class MediaService {
  constructor(
    private readonly restaurants: RestaurantRepository,
    private readonly items: MenuItemRepository,
    private readonly access: RestaurantAccessService,
    private readonly transactions: MongoTransactionService,
    private readonly storage: CloudinaryStorageService,
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  async uploadRestaurant(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    file: ImageFile | undefined,
    correlationId?: string,
  ): Promise<RestaurantResponse> {
    const current = await this.ownedActive(actor, restaurantId);
    const ownerId = new Types.ObjectId(actor.userId);
    return this.uploadAndAssign(
      file,
      current.logo_public_id,
      {
        restaurantId: restaurantId.toHexString(),
        resourceId: restaurantId.toHexString(),
        correlationId,
      },
      async (image, session) => {
        await this.ownedActive(actor, restaurantId, session);
        const result = await this.restaurants.replaceImageOwnedActive(
          restaurantId,
          ownerId,
          {
            expectedUrl: current.logo_url,
            expectedPublicId: current.logo_public_id,
            url: image.secureUrl,
            publicId: image.publicId,
          },
          session,
        );
        if (!result) throw changed();
        return toRestaurantResponse(result);
      },
      async (image) => {
        const result = await this.restaurants.findOwnedWithImage(restaurantId, ownerId);
        return result?.logo_public_id === image.publicId && result.logo_url === image.secureUrl
          ? toRestaurantResponse(result)
          : null;
      },
    );
  }

  async uploadMenuItem(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    itemId: Types.ObjectId,
    file: ImageFile | undefined,
    correlationId?: string,
  ): Promise<MenuItemResponse> {
    await this.ownedActive(actor, restaurantId);
    const current = await this.items.findByIdInRestaurant(itemId, restaurantId).catch(() => {
      throw unavailable();
    });
    if (!current || current.deleted_at !== null) throw missing();
    return this.uploadAndAssign(
      file,
      current.image_public_id,
      { restaurantId: restaurantId.toHexString(), resourceId: itemId.toHexString(), correlationId },
      async (image, session) => {
        await this.ownedActive(actor, restaurantId, session);
        // Serializes parent archive with assignment after the external provider call.
        if (!(await this.restaurants.touchActive(restaurantId, session))) throw changed();
        const result = await this.items.replaceImageInRestaurant(
          itemId,
          restaurantId,
          {
            expectedUrl: current.image_url,
            expectedPublicId: current.image_public_id,
            url: image.secureUrl,
            publicId: image.publicId,
          },
          session,
        );
        if (!result) throw changed();
        return toMenuItemResponse(result);
      },
      async (image) => {
        const result = await this.items.findByIdInRestaurant(itemId, restaurantId);
        return result?.image_public_id === image.publicId && result.image_url === image.secureUrl
          ? toMenuItemResponse(result)
          : null;
      },
    );
  }

  private async ownedActive(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<RestaurantImageRecord> {
    try {
      await this.access.resolve(
        actor,
        restaurantId,
        ['restaurant:manage', 'operations:access'],
        session,
      );
      const result = await this.restaurants.findOwnedWithImage(
        restaurantId,
        new Types.ObjectId(actor.userId),
        session,
      );
      if (!result || result.deleted_at !== null) throw missing();
      return result;
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw unavailable();
    }
  }

  private async uploadAndAssign<T>(
    file: ImageFile | undefined,
    oldPublicId: string | null,
    context: UploadLogContext,
    assign: (image: CloudinaryUploadResult, session: ClientSession) => Promise<T>,
    readAssigned: (image: CloudinaryUploadResult) => Promise<T | null>,
  ): Promise<T> {
    if (!this.config.upload.enabled) throw unavailable();
    if (!file || file.size === 0 || imageMimeType(file.buffer) !== file.mimetype)
      throw new ApiException(
        400,
        ERROR_CODES.VALIDATION,
        'A valid JPEG, PNG or WebP is required.',
        {
          reason: 'INVALID_PAYLOAD',
        },
      );
    let image: CloudinaryUploadResult;
    try {
      image = await this.storage.upload(file.path, {
        resource_type: 'image',
        folder: `omnidine/${context.restaurantId}`,
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
        overwrite: false,
        unique_filename: true,
      });
    } catch {
      throw unavailable();
    }
    let result: T;
    try {
      result = await this.transactions.run((session) => assign(image, session));
    } catch (error: unknown) {
      // A commit response can be lost: never delete an image still assigned in Mongo.
      let committed: T | null;
      try {
        committed = await readAssigned(image);
      } catch {
        this.logCleanup(context, image.publicId, 'IMAGE_RESULT_UNKNOWN');
        throw unavailable('RESULT_UNKNOWN');
      }
      if (committed !== null) result = committed;
      else {
        if (unknownCommit(error)) {
          this.logCleanup(context, image.publicId, 'IMAGE_RESULT_UNKNOWN');
          throw unavailable('RESULT_UNKNOWN');
        }
        await this.cleanup(image.publicId, context);
        if (error instanceof ApiException) throw error;
        throw unavailable();
      }
    }
    if (oldPublicId !== null && oldPublicId !== image.publicId)
      await this.cleanup(oldPublicId, context);
    return result;
  }

  private async cleanup(publicId: string, context: UploadLogContext): Promise<void> {
    try {
      await this.storage.delete(publicId);
    } catch {
      this.logCleanup(context, publicId, 'IMAGE_CLEANUP_FAILED');
    }
  }

  private logCleanup(context: UploadLogContext, publicId: string, reason: string): void {
    try {
      this.logger.warn('Image cleanup requires reconciliation.', { ...context, publicId, reason });
    } catch {
      // Cleanup and its log must not turn an already committed assignment into a failure.
    }
  }
}
