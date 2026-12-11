import { loadOpenApiDocument } from 'src/infrastructure/http/swagger.setup';

describe('packaged OpenAPI', () => {
  it('loads the canonical contract with the expected public probes and cookie scheme', () => {
    const document = loadOpenApiDocument();
    expect(document.openapi).toBe('3.0.3');
    expect(Object.keys(document.paths)).toHaveLength(57);
    expect(document.paths['/health']?.get?.security).toEqual([]);
    expect(document.paths['/health/ready']?.get?.responses).toHaveProperty('503');
    expect(document.components?.securitySchemes?.RefreshCookie).toMatchObject({
      type: 'apiKey',
      in: 'cookie',
      name: 'omnidine_refresh_token',
    });
  });
});
