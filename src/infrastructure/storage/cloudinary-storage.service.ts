import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import type { UploadApiOptions } from 'cloudinary';
import { AppConfigService } from 'src/config/config.service';

export interface CloudinaryUploadResult {
  readonly secureUrl: string;
  readonly publicId: string;
}

interface CloudinaryCredentials {
  readonly cloud_name: string;
  readonly api_key: string;
  readonly api_secret: string;
}

@Injectable()
export class CloudinaryStorageService {
  constructor(private readonly config: AppConfigService) {}

  async upload(filePath: string, options: UploadApiOptions): Promise<CloudinaryUploadResult> {
    const credentials = this.credentials();
    const result = await cloudinary.uploader.upload(filePath, { ...options, ...credentials });
    return { secureUrl: result.secure_url, publicId: result.public_id };
  }

  async delete(publicId: string): Promise<void> {
    const credentials = this.credentials();
    await cloudinary.uploader.destroy(publicId, { ...credentials, resource_type: 'image' });
  }

  private credentials(): CloudinaryCredentials {
    const storage = this.config.upload;
    if (!storage.enabled) throw new ServiceUnavailableException('Image uploads are disabled');
    if (!storage.cloudinaryName || !storage.cloudinaryApiKey || !storage.cloudinaryApiSecret) {
      throw new ServiceUnavailableException('Image storage is unavailable');
    }
    // Explicit request options avoid sharing credentials through SDK-global mutable config.
    return {
      cloud_name: storage.cloudinaryName,
      api_key: storage.cloudinaryApiKey,
      api_secret: storage.cloudinaryApiSecret,
    };
  }
}
