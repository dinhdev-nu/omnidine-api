import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { AppConfigService } from 'src/config/config.service';
import { CloudinaryStorageService } from 'src/infrastructure/storage/cloudinary-storage.service';

jest.mock('cloudinary', () => ({
  v2: {
    config: jest.fn(),
    uploader: {
      upload: jest
        .fn()
        .mockResolvedValue({ secure_url: 'https://images.test/image', public_id: 'folder/image' }),
      destroy: jest.fn().mockResolvedValue({ result: 'ok' }),
    },
  },
}));

function service(enabled: boolean, credentials = true): CloudinaryStorageService {
  return new CloudinaryStorageService(
    new AppConfigService(
      new ConfigService({
        upload: {
          enabled,
          ...(credentials
            ? {
                cloudinaryName: 'test-cloud',
                cloudinaryApiKey: 'unit-key',
                cloudinaryApiSecret: 'unit-secret',
              }
            : {}),
        },
      }),
    ),
  );
}

describe('Cloudinary storage technical boundary', () => {
  beforeEach(() => jest.clearAllMocks());

  it('does not configure the SDK or contact storage when disabled, including direct service calls', async () => {
    const storage = service(false);
    await expect(storage.upload('file.png', {})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(storage.delete('folder/image')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(cloudinary.config).not.toHaveBeenCalled();
    expect(cloudinary.uploader.upload).not.toHaveBeenCalled();
    expect(cloudinary.uploader.destroy).not.toHaveBeenCalled();
  });

  it('rejects missing enabled-mode credentials before making a provider call', async () => {
    await expect(service(true, false).upload('file.png', {})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(cloudinary.uploader.upload).not.toHaveBeenCalled();
  });

  it('passes explicit credentials per request and maps the provider result without global SDK configuration', async () => {
    const storage = service(true);
    await expect(
      storage.upload('file.png', { resource_type: 'auto', folder: 'folder' }),
    ).resolves.toEqual({
      secureUrl: 'https://images.test/image',
      publicId: 'folder/image',
    });
    expect(cloudinary.uploader.upload).toHaveBeenCalledWith('file.png', {
      resource_type: 'auto',
      folder: 'folder',
      cloud_name: 'test-cloud',
      api_key: 'unit-key',
      api_secret: 'unit-secret',
    });
    await storage.delete('folder/image');
    expect(cloudinary.uploader.destroy).toHaveBeenCalledWith('folder/image', {
      resource_type: 'image',
      cloud_name: 'test-cloud',
      api_key: 'unit-key',
      api_secret: 'unit-secret',
    });
    expect(cloudinary.config).not.toHaveBeenCalled();
  });
});
