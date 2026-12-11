import { registerAs } from '@nestjs/config';

export const DEFAULT_UPLOAD_MAX_FILE_SIZE = 5 * 1024 * 1024;
export const DEFAULT_UPLOAD_MIME_TYPES = 'image/jpeg,image/png,image/webp';

export interface IUploadConfig {
  enabled: boolean;
  destination: string;
  maxFileSize: number;
  allowedMimeTypes: string[];
  cloudinaryName?: string;
  cloudinaryApiKey?: string;
  cloudinaryApiSecret?: string;
}

export default registerAs(
  'upload',
  (): IUploadConfig => ({
    enabled: process.env.UPLOAD_ENABLED === 'true',
    destination: process.env.UPLOAD_DESTINATION ?? '',
    maxFileSize: Number(
      process.env.UPLOAD_MAX_FILE_SIZE ?? DEFAULT_UPLOAD_MAX_FILE_SIZE,
    ),
    allowedMimeTypes: (
      process.env.UPLOAD_ALLOWED_MIME_TYPES ?? DEFAULT_UPLOAD_MIME_TYPES
    )
      .split(',')
      .map((type) => type.trim()),
    cloudinaryName: process.env.CLOUDINARY_CLOUD_NAME,
    cloudinaryApiKey: process.env.CLOUDINARY_API_KEY,
    cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET,
  }),
);
