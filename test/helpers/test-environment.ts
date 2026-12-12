import { loadLocalEnvironment } from '../../scripts/local-environment';

// Jest runs this before any imports that initialize Nest configuration.
export const testEnvironment = loadLocalEnvironment('test');
delete process.env.REDIS_PASSWORD;
Object.assign(process.env, testEnvironment.values);
