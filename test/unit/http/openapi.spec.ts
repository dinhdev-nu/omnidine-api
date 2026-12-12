import { loadOpenApiDocument } from 'src/infrastructure/http/swagger.setup';
import { validateOpenApiDocument } from '../../../scripts/validate-openapi';

describe('packaged OpenAPI', () => {
  it('loads the canonical contract with the expected public probes and cookie scheme', () => {
    const document = loadOpenApiDocument();
    expect(validateOpenApiDocument(document).operations).toBe(71);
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

  it.each([
    [{ parameters: [] }, /missing path parameter restaurantId/],
    [
      {
        parameters: [
          { in: 'path', name: 'restaurantId', required: false, schema: { type: 'string' } },
        ],
      },
      /invalid path parameter restaurantId/,
    ],
    [{ 'x-requirements': ['FR-REPORT-99'] }, /unknown SRS requirement/],
    [{ 'x-requirements': ['NFR-01'] }, /Untraced SRS requirements: FR-REPORT-01/],
    [{ 'x-roles': [] }, /invalid x-roles/],
    [{ security: [] }, /expected BearerAuth/],
  ] as const)('rejects invalid operation metadata %j', (change, expected) => {
    const document = loadOpenApiDocument();
    const report = document.paths['/restaurants/{restaurantId}/reports/daily'].get;
    if (!report) throw new Error('Missing report operation.');
    Object.assign(report, change);
    expect(() => validateOpenApiDocument(document)).toThrow(expected);
  });
});
