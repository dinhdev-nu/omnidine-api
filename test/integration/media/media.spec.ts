import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AppConfigService } from 'src/config/config.service';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { CloudinaryStorageService } from 'src/infrastructure/storage/cloudinary-storage.service';
import type { CloudinaryUploadResult } from 'src/infrastructure/storage/cloudinary-storage.service';
import { MenuItemRepository } from 'src/modules/menu/persistence/menu-item.repository';
import { record, string } from '../../helpers/auth-test-app';
import { catalogTestApp } from '../../helpers/catalog-test-app';
import type { CatalogTestApp } from '../../helpers/catalog-test-app';
import { checkExchange } from '../../helpers/openapi-contract';
import { gate } from '../../helpers/tenant-test-app';
import type { TenantActor } from '../../helpers/tenant-test-app';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+y1lcAAAAASUVORK5CYII=',
  'base64',
);

interface ImageScenario {
  owner: TenantActor;
  restaurantId: Types.ObjectId;
  resourceId: Types.ObjectId;
  path: string;
  collection: 'restaurants' | 'menu_items';
  urlField: 'logo_url' | 'image_url';
  publicIdField: 'logo_public_id' | 'image_public_id';
  oldImage: CloudinaryUploadResult;
}

function image(): CloudinaryUploadResult {
  const id = randomUUID();
  return { publicId: `test/${id}`, secureUrl: `https://images.example.test/${id}.png` };
}

describe('Scoped image upload, assignment, replacement and recovery through real HTTP/Mongo', () => {
  let state: CatalogTestApp;
  let uploadSpy: jest.SpyInstance<
    ReturnType<CloudinaryStorageService['upload']>,
    Parameters<CloudinaryStorageService['upload']>
  >;
  let deleteSpy: jest.SpyInstance<
    ReturnType<CloudinaryStorageService['delete']>,
    Parameters<CloudinaryStorageService['delete']>
  >;
  beforeAll(async () => {
    state = await catalogTestApp();
  }, 30_000);
  beforeEach(async () => {
    await state.clearIpQuotas();
    const config = state.app.get(AppConfigService);
    const upload = config.upload;
    jest.spyOn(config, 'upload', 'get').mockReturnValue({ ...upload, enabled: true });
    const provider = state.app.get(CloudinaryStorageService);
    uploadSpy = jest.spyOn(provider, 'upload').mockImplementation(() => Promise.resolve(image()));
    deleteSpy = jest.spyOn(provider, 'delete').mockResolvedValue(undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  async function scenario(kind: 'restaurant' | 'item'): Promise<ImageScenario> {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const restaurantId = new Types.ObjectId(string(restaurant.id));
    const oldImage = image();
    let result: ImageScenario;
    if (kind === 'restaurant')
      result = {
        owner,
        restaurantId,
        resourceId: restaurantId,
        path: `/restaurants/${restaurantId.toHexString()}/image`,
        collection: 'restaurants',
        urlField: 'logo_url',
        publicIdField: 'logo_public_id',
        oldImage,
      };
    else {
      const category = await state.category(owner, restaurantId.toHexString());
      const item = await state.item(owner, restaurantId.toHexString(), string(category.id));
      const itemId = new Types.ObjectId(string(item.id));
      result = {
        owner,
        restaurantId,
        resourceId: itemId,
        path: `/restaurants/${restaurantId.toHexString()}/menu/items/${itemId.toHexString()}/image`,
        collection: 'menu_items',
        urlField: 'image_url',
        publicIdField: 'image_public_id',
        oldImage,
      };
    }
    await state.db.collection(result.collection).updateOne(
      { _id: result.resourceId },
      {
        $set: {
          [result.urlField]: oldImage.secureUrl,
          [result.publicIdField]: oldImage.publicId,
        },
      },
    );
    return result;
  }

  function stored(target: ImageScenario) {
    return state.db.collection<Record<string, unknown>>(target.collection).findOne({
      _id: target.resourceId,
    });
  }

  async function upload(
    path: string,
    token: string | null,
    input: {
      bytes?: Buffer;
      mimeType?: string;
      file?: boolean;
      duplicateFile?: boolean;
      fields?: Record<string, string>;
      correlationId?: string;
    } = {},
  ): Promise<{ status: number; body: Record<string, unknown>; data: Record<string, unknown> }> {
    const form = new FormData();
    if (input.file !== false) {
      const file = new Blob([Uint8Array.from(input.bytes ?? PNG)], {
        type: input.mimeType ?? 'image/png',
      });
      form.append('file', file, 'image.png');
      if (input.duplicateFile) form.append('file', file, 'another.png');
    }
    for (const [key, value] of Object.entries(input.fields ?? {})) form.append(key, value);
    const response = await fetch((await state.app.getUrl()) + path, {
      method: 'POST',
      headers: {
        Connection: 'close',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(input.correlationId ? { 'X-Correlation-ID': input.correlationId } : {}),
      },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    const body = record(await response.json());
    checkExchange('POST', path, form, response, body);
    return { status: response.status, body, data: body.data ? record(body.data) : {} };
  }

  it.each(['restaurant', 'item'] as const)(
    'replaces the owned %s image, persists the provider ID internally and cleans the old image after commit',
    async (kind) => {
      const target = await scenario(kind);
      const provider = state.app.get(CloudinaryStorageService);
      const uploaded = image();
      jest.spyOn(provider, 'upload').mockResolvedValueOnce(uploaded);
      let assignedDuringCleanup: unknown;
      jest.spyOn(provider, 'delete').mockImplementationOnce(async () => {
        assignedDuringCleanup = (await stored(target))?.[target.publicIdField];
      });
      const result = await upload(target.path, target.owner.token);
      expect(result.status).toBe(200);
      expect(result.data[target.urlField]).toBe(uploaded.secureUrl);
      expect(result.data).not.toHaveProperty(target.publicIdField);
      expect(await stored(target)).toMatchObject({
        [target.urlField]: uploaded.secureUrl,
        [target.publicIdField]: uploaded.publicId,
      });
      const path: unknown = expect.any(String);
      expect(uploadSpy).toHaveBeenCalledWith(
        path,
        expect.objectContaining({
          folder: `omnidine/${target.restaurantId.toHexString()}`,
          resource_type: 'image',
          overwrite: false,
        }),
      );
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(deleteSpy).toHaveBeenCalledWith(target.oldImage.publicId);
      expect(assignedDuringCleanup).toBe(uploaded.publicId);
    },
  );

  it('denies Staff, cross-tenant, anonymous and archived access before the provider is called', async () => {
    const target = await scenario('item');
    const other = await scenario('item');
    const staff = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    await state.staff(target.owner, target.restaurantId.toHexString(), staff);
    expect((await upload(target.path, null)).status).toBe(401);
    expect((await upload(target.path, staff.token)).status).toBe(403);
    expect((await upload(target.path, other.owner.token)).status).toBe(404);
    expect((await upload(target.path, admin.token)).status).toBe(404);
    expect(
      (
        await upload(
          `/restaurants/${target.restaurantId.toHexString()}/menu/items/${other.resourceId.toHexString()}/image`,
          target.owner.token,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(`/restaurants/${target.restaurantId.toHexString()}`, undefined, {
          method: 'DELETE',
          token: target.owner.token,
        })
      ).status,
    ).toBe(200);
    expect((await upload(target.path, target.owner.token)).status).toBe(403);
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it('rejects fake or mismatched MIME, missing/extra input and oversized files before provider or DB mutation', async () => {
    const target = await scenario('restaurant');
    const before = await stored(target);
    for (const input of [
      { bytes: Buffer.from('This is not a PNG.') },
      { mimeType: 'image/jpeg' },
      { mimeType: 'image/gif' },
      { file: false },
      { bytes: Buffer.alloc(0) },
      { duplicateFile: true },
      { fields: { imgUrl: 'https://untrusted.example.test/image.png' } },
    ])
      expect((await upload(target.path, target.owner.token, input)).status).toBe(400);
    const tooLarge = Buffer.alloc(5 * 1024 * 1024 + 1);
    PNG.copy(tooLarge);
    expect((await upload(target.path, target.owner.token, { bytes: tooLarge })).status).toBe(413);
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(await stored(target)).toEqual(before);
  });

  it('returns unavailable when uploads are disabled without requiring credentials or touching the provider', async () => {
    const target = await scenario('restaurant');
    const config = state.app.get(AppConfigService);
    jest.spyOn(config, 'upload', 'get').mockReturnValue({ ...config.upload, enabled: false });
    const result = await upload(target.path, target.owner.token);
    expect(result.status).toBe(503);
    expect(result.body.details).toMatchObject({ reason: 'DEPENDENCY_UNAVAILABLE' });
    expect(uploadSpy).not.toHaveBeenCalled();
    expect((await stored(target))?.[target.urlField]).toBe(target.oldImage.secureUrl);
  });

  it('retains the old image if the provider upload fails', async () => {
    const target = await scenario('item');
    const before = await stored(target);
    const provider = state.app.get(CloudinaryStorageService);
    jest.spyOn(provider, 'upload').mockRejectedValueOnce(new Error('provider-secret-failure'));
    const result = await upload(target.path, target.owner.token);
    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body)).not.toContain('provider-secret-failure');
    expect(await stored(target)).toEqual(before);
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it('rolls back assignment and the parent write on DB failure, then deletes only the new upload', async () => {
    const target = await scenario('item');
    const before = await stored(target);
    const parent = await state.db.collection('restaurants').findOne({ _id: target.restaurantId });
    const provider = state.app.get(CloudinaryStorageService);
    const uploaded = image();
    jest.spyOn(provider, 'upload').mockResolvedValueOnce(uploaded);
    const items = state.app.get(MenuItemRepository);
    const original = items.replaceImageInRestaurant.bind(items);
    jest.spyOn(items, 'replaceImageInRestaurant').mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new Error('Assignment response failed before commit.');
    });
    expect((await upload(target.path, target.owner.token)).status).toBe(503);
    expect(await stored(target)).toEqual(before);
    expect(await state.db.collection('restaurants').findOne({ _id: target.restaurantId })).toEqual(
      parent,
    );
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).toHaveBeenCalledWith(uploaded.publicId);
    expect(deleteSpy).not.toHaveBeenCalledWith(target.oldImage.publicId);
  });

  it('rejects a stale concurrent assignment and never deletes the image assigned by the winner', async () => {
    const target = await scenario('restaurant');
    const provider = state.app.get(CloudinaryStorageService);
    const staleImage = image();
    const winnerImage = image();
    const barrier = gate();
    jest
      .spyOn(provider, 'upload')
      .mockImplementationOnce(async () => {
        barrier.arrive();
        await barrier.wait;
        return staleImage;
      })
      .mockResolvedValueOnce(winnerImage);
    const stale = upload(target.path, target.owner.token);
    try {
      await barrier.reached;
      const winner = await upload(target.path, target.owner.token);
      expect(winner.status).toBe(200);
      barrier.release();
      const result = await stale;
      expect(result.status).toBe(409);
      expect(result.body.details).toMatchObject({ reason: 'IMAGE_CHANGED' });
      expect((await stored(target))?.[target.publicIdField]).toBe(winnerImage.publicId);
      expect(deleteSpy).toHaveBeenCalledWith(target.oldImage.publicId);
      expect(deleteSpy).toHaveBeenCalledWith(staleImage.publicId);
      expect(deleteSpy).not.toHaveBeenCalledWith(winnerImage.publicId);
    } finally {
      barrier.release();
      await stale;
    }
  });

  it.each([
    {
      resource: 'restaurant',
      archive: 'restaurant',
      status: 403,
      reason: 'RESTAURANT_ARCHIVED',
    },
    { resource: 'item', archive: 'restaurant', status: 403, reason: 'RESTAURANT_ARCHIVED' },
    { resource: 'item', archive: 'item', status: 409, reason: 'IMAGE_CHANGED' },
  ] as const)(
    'rejects the $resource image after $archive archive commits while the provider is pending',
    async ({ resource, archive, status, reason }) => {
      const target = await scenario(resource);
      const uploaded = image();
      const barrier = gate();
      uploadSpy.mockImplementationOnce(async () => {
        barrier.arrive();
        await barrier.wait;
        return uploaded;
      });
      const pending = upload(target.path, target.owner.token);
      try {
        await barrier.reached;
        expect(uploadSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).not.toHaveBeenCalled();
        const archivePath =
          `/restaurants/${target.restaurantId.toHexString()}` +
          (archive === 'item' ? `/menu/items/${target.resourceId.toHexString()}` : '');
        const archived = await state.request(archivePath, undefined, {
          method: 'DELETE',
          token: target.owner.token,
        });
        expect(archived.status).toBe(200);
        const afterArchive = await stored(target);
        const parentAfterArchive = await state.db
          .collection('restaurants')
          .findOne({ _id: target.restaurantId });
        if (!afterArchive || !parentAfterArchive)
          throw new Error('Archive must retain the resource and its parent.');
        expect(
          archive === 'item' ? afterArchive.deleted_at : parentAfterArchive.deleted_at,
        ).toBeInstanceOf(Date);
        expect(afterArchive).toMatchObject({
          [target.urlField]: target.oldImage.secureUrl,
          [target.publicIdField]: target.oldImage.publicId,
        });
        barrier.release();
        const result = await pending;
        expect(result.status).toBe(status);
        expect(result.body.details).toMatchObject({ reason });
        expect(await stored(target)).toEqual(afterArchive);
        expect(
          await state.db.collection('restaurants').findOne({ _id: target.restaurantId }),
        ).toEqual(parentAfterArchive);
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(uploaded.publicId);
        expect(deleteSpy).not.toHaveBeenCalledWith(target.oldImage.publicId);
      } finally {
        barrier.release();
        await pending;
      }
    },
  );

  it('logs failed old-image cleanup with request correlation and preserves the committed new image', async () => {
    const target = await scenario('item');
    const provider = state.app.get(CloudinaryStorageService);
    const uploaded = image();
    const correlationId = `media-cleanup-${randomUUID()}`;
    jest.spyOn(provider, 'upload').mockResolvedValueOnce(uploaded);
    jest.spyOn(provider, 'delete').mockRejectedValueOnce(new Error('Cleanup is unavailable.'));
    const warn = jest.spyOn(state.app.get(AppLoggerService), 'warn');
    const result = await upload(target.path, target.owner.token, { correlationId });
    expect(result.status).toBe(200);
    expect(result.body.correlationId).toBe(correlationId);
    expect((await stored(target))?.[target.publicIdField]).toBe(uploaded.publicId);
    expect(warn).toHaveBeenCalledWith(
      'Image cleanup requires reconciliation.',
      expect.objectContaining({
        correlationId,
        restaurantId: target.restaurantId.toHexString(),
        resourceId: target.resourceId.toHexString(),
        publicId: target.oldImage.publicId,
        reason: 'IMAGE_CLEANUP_FAILED',
      }),
    );
    expect(deleteSpy).not.toHaveBeenCalledWith(uploaded.publicId);
  });

  it('recovers an assignment committed before its response was lost without deleting the assigned new image', async () => {
    const target = await scenario('restaurant');
    const provider = state.app.get(CloudinaryStorageService);
    const uploaded = image();
    jest.spyOn(provider, 'upload').mockResolvedValueOnce(uploaded);
    const transactions = state.app.get(MongoTransactionService);
    const original = transactions.run.bind(transactions);
    jest.spyOn(transactions, 'run').mockImplementationOnce(async (callback) => {
      await original(callback);
      throw Object.assign(new Error('Commit response was lost.'), {
        errorLabels: ['UnknownTransactionCommitResult'],
      });
    });
    const result = await upload(target.path, target.owner.token);
    expect(result.status).toBe(200);
    expect(result.data.logo_url).toBe(uploaded.secureUrl);
    expect((await stored(target))?.logo_public_id).toBe(uploaded.publicId);
    expect(deleteSpy).toHaveBeenCalledWith(target.oldImage.publicId);
    expect(deleteSpy).not.toHaveBeenCalledWith(uploaded.publicId);
  });

  it.each(['unknown label', 'driver deadline'])(
    'retains a new upload after %s when reconciliation has not found assignment yet',
    async (failure) => {
      const target = await scenario('restaurant');
      const before = await stored(target);
      const provider = state.app.get(CloudinaryStorageService);
      const uploaded = image();
      jest.spyOn(provider, 'upload').mockResolvedValueOnce(uploaded);
      const error =
        failure === 'unknown label'
          ? Object.assign(new Error('Commit result is not known.'), {
              errorLabels: ['UnknownTransactionCommitResult'],
            })
          : Object.assign(new Error('Commit deadline elapsed.'), {
              name: 'MongoOperationTimeoutError',
            });
      jest.spyOn(state.app.get(MongoTransactionService), 'run').mockRejectedValueOnce(error);
      const result = await upload(target.path, target.owner.token);
      expect(result.status).toBe(503);
      expect(result.body.details).toMatchObject({ reason: 'RESULT_UNKNOWN' });
      expect(await stored(target)).toEqual(before);
      expect(deleteSpy).not.toHaveBeenCalled();
    },
  );
});
