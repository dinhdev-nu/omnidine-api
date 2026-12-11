import type { Config } from 'jest';
import { homedir } from 'node:os';
import { join } from 'node:path';

const config: Config = {
  rootDir: '.',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
  transform: { '^.+\\.tsx?$': 'ts-jest' },
  cacheDirectory: join(
    process.env.CODEX_HOME ?? join(homedir(), '.codex'),
    'test-artifacts',
    'omnidine',
    'jest-cache',
  ),
  coverageDirectory: join(
    process.env.CODEX_HOME ?? join(homedir(), '.codex'),
    'test-artifacts',
    'omnidine',
    'coverage',
  ),
  projects: [
    {
      displayName: 'unit',
      rootDir: '.',
      testEnvironment: 'node',
      moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
      transform: { '^.+\\.tsx?$': 'ts-jest' },
      testMatch: ['<rootDir>/test/unit/**/*.spec.ts'],
    },
    {
      displayName: 'integration',
      rootDir: '.',
      testEnvironment: 'node',
      moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
      transform: { '^.+\\.tsx?$': 'ts-jest' },
      testMatch: ['<rootDir>/test/integration/**/*.spec.ts'],
    },
    {
      displayName: 'e2e',
      rootDir: '.',
      testEnvironment: 'node',
      moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
      transform: { '^.+\\.tsx?$': 'ts-jest' },
      testMatch: ['<rootDir>/test/e2e/**/*.e2e-spec.ts'],
    },
  ],
};

export default config;
