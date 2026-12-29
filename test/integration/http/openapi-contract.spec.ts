import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { agent as request } from 'supertest';
import { record, string } from '../../helpers/auth-test-app';
import { catalogTestApp } from '../../helpers/catalog-test-app';
import type { CatalogTestApp } from '../../helpers/catalog-test-app';
import { contract, operations } from '../../helpers/openapi-contract';

describe('OpenAPI contract on the complete Nest application', () => {
  let state: CatalogTestApp;

  beforeAll(async () => {
    state = await catalogTestApp();
  }, 30_000);
  beforeEach(async () => state.clearIpQuotas());
  afterAll(async () => {
    if (state) await state.close();
  });

  it('registers exactly the specified methods, paths and initial success statuses', () => {
    // Scan live controller metadata independently of the packaged document served at /api-docs.
    const routes = operations(
      SwaggerModule.createDocument(state.app, new DocumentBuilder().build()),
    );
    expect(routes.map(({ key }) => key).sort()).toEqual(contract.map(({ key }) => key).sort());
    for (const { key, operation } of contract) {
      const registered = routes.find((route) => route.key === key);
      // A first write returns 201 even when a replay may also return 200.
      const initial = Object.keys(operation.responses)
        .filter((code) => code.startsWith('2'))
        .sort()
        .at(-1);
      expect({ key, statuses: Object.keys(registered?.operation.responses ?? {}) }).toEqual({
        key,
        statuses: [initial],
      });
    }
  });

  it('requires a Bearer session on every protected route and honors the cookie and probe exceptions', async () => {
    for (const { method, path, operation, bearer } of contract) {
      if (
        !bearer &&
        !path.startsWith('/health') &&
        !operation.security?.some((scheme) => Object.hasOwn(scheme, 'RefreshCookie'))
      )
        continue;
      const url = path.replace(/\{\w+\}/gu, new Types.ObjectId().toHexString());
      const result = await state.request(url, operation.requestBody ? {} : undefined, { method });
      const status = bearer || path === '/auths/refresh-token' ? 401 : 200;
      expect({ path, status: result.status }).toEqual({ path, status });
      expect(operation.responses).toHaveProperty(String(status));
      if (status === 401) {
        expect(result.body).toMatchObject({ success: false, path: url, errorCode: 'AUTH_001' });
      } else if (path.startsWith('/health')) {
        expect(Object.keys(result.body).sort()).toEqual(['status', 'timestamp']);
        expect(result.body.status).toBe('ok');
      } else {
        expect(result.body).toMatchObject({ success: true, statusCode: 200 });
      }
    }
  }, 20_000);

  it('rejects unknown query fields after the declared role checks on every business route', async () => {
    const owner = await state.fixture();
    const staff = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    await state.staff(owner, restaurantId, staff);
    for (const { path, method, operation, bearer, key } of contract) {
      if (path.startsWith('/health')) continue;
      const url = path
        .replace('{restaurantId}', restaurantId)
        .replace('{slug}', string(restaurant.slug))
        .replace('{qrCode}', randomUUID())
        .replace(/\{\w+\}/gu, new Types.ObjectId().toHexString());
      const query = path.endsWith('/reports')
        ? '?from=2026-12-09&to=2026-12-09&unexpected=1'
        : '?unexpected=1';
      const roles = record(operation)['x-roles'];
      if (!Array.isArray(roles)) throw new Error(`Missing roles at ${key}.`);
      const actor = roles.includes('admin') ? admin : owner;
      const send = (token: string | null) =>
        state.request(url + query, operation.requestBody ? {} : undefined, { method, token });
      const result = await send(bearer ? actor.token : null);
      expect({ key, status: result.status }).toEqual({ key, status: 400 });
      expect(result.body).toMatchObject({
        success: false,
        path: url,
        errorCode: 'VALIDATION_001',
        details: { reason: 'INVALID_PAYLOAD' },
      });
      // A failed body DTO must not accidentally satisfy the unknown-query assertion.
      const fields = record(result.body.details).field_errors;
      if (fields !== undefined) expect(fields).toHaveProperty('unexpected');
      if (path.startsWith('/restaurants/{restaurantId}') || roles.includes('admin')) {
        const restricted = await send(staff.token);
        expect({ key, status: restricted.status }).toEqual({
          key,
          status: roles.includes('staff') ? 400 : 403,
        });
      }
    }
  }, 30_000);

  it('rejects unsolicited GET and archive bodies before reading private data or changing records', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const empty = await state.category(owner, restaurantId, { name: 'Empty category' });
    const category = await state.category(owner, restaurantId);
    const item = await state.item(owner, restaurantId, string(category.id));
    const url = `/restaurants/${restaurantId}`;
    const server = request(state.app.getHttpServer());
    const token = string(owner.token);
    await server
      .get('/users/me')
      .auth(token, { type: 'bearer' })
      .send({ role: 'admin' })
      .expect(400);
    for (const [path, collection, id] of [
      [`${url}/menu/categories/${string(empty.id)}`, 'menu_categories', string(empty.id)],
      [`${url}/menu/items/${string(item.id)}`, 'menu_items', string(item.id)],
      [url, 'restaurants', restaurantId],
    ]) {
      const read = () => state.db.collection(collection).findOne({ _id: new Types.ObjectId(id) });
      const before = await read();
      expect(before).not.toBeNull();
      await server
        .delete(path)
        .auth(token, { type: 'bearer' })
        .send({ owner_id: owner.id })
        .expect(400);
      expect(await read()).toEqual(before);
    }
  }, 15_000);
});
