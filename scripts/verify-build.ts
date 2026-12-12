import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

for (const asset of [
  'infrastructure/http/openapi.yaml',
  'modules/auth/notifications/templates/verify-email.html',
  'modules/auth/notifications/templates/reset-password.html',
]) {
  const source = readFileSync(resolve(__dirname, '../src', asset));
  const packaged = readFileSync(resolve(__dirname, '../dist', asset));
  if (!source.length || !source.equals(packaged))
    throw new Error(`Missing or stale runtime asset: ${asset}`);
}
console.log('Packaged OpenAPI and email templates match the source.');
