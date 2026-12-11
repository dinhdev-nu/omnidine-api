import type { Config } from 'jest';
import { homedir } from 'node:os';
import { join } from 'node:path';

const artifactDirectory =
  process.env.OMNIDINE_OUTPUT_DIR ??
  join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'test-artifacts', 'omnidine');

const config: Config = {
  rootDir: '.',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
  transform: { '^.+\\.tsx?$': 'ts-jest' },
  cacheDirectory: join(artifactDirectory, 'jest-cache'),
  coverageDirectory: join(artifactDirectory, 'coverage'),
  projects: [
    {
      displayName: 'unit',
      cacheDirectory: join(artifactDirectory, 'jest-cache', 'unit'),
      rootDir: '.',
      testEnvironment: 'node',
      moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
      transform: { '^.+\\.tsx?$': 'ts-jest' },
      testMatch: ['<rootDir>/test/unit/**/*.spec.ts'],
    },
    {
      displayName: 'integration',
      cacheDirectory: join(artifactDirectory, 'jest-cache', 'integration'),
      rootDir: '.',
      testEnvironment: 'node',
      moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
      transform: { '^.+\\.tsx?$': 'ts-jest' },
      testMatch: ['<rootDir>/test/integration/**/*.spec.ts'],
    },
    {
      displayName: 'e2e',
      cacheDirectory: join(artifactDirectory, 'jest-cache', 'e2e'),
      rootDir: '.',
      testEnvironment: 'node',
      moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
      transform: { '^.+\\.tsx?$': 'ts-jest' },
      testMatch: ['<rootDir>/test/e2e/**/*.e2e-spec.ts'],
    },
  ],
};

export default config;
