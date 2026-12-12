import { checkExamples } from '../../helpers/openapi-contract';

it('validates the JSON request, response and error examples against their OpenAPI schemas', () => {
  expect(checkExamples()).toBeGreaterThan(0);
});
