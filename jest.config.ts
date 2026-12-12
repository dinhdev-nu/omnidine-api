import type { Config } from 'jest';

const config: Config = {
  rootDir: '.',
  cacheDirectory: '<rootDir>/node_modules/.cache/jest',
  coverageDirectory: '<rootDir>/coverage',
  projects: ['unit', 'integration', 'e2e', 'performance'].map((suite) => ({
    displayName: suite,
    cacheDirectory: `<rootDir>/node_modules/.cache/jest/${suite}`,
    rootDir: '.',
    roots: [`<rootDir>/test/${suite}`],
    testEnvironment: 'node',
    setupFiles: suite === 'unit' ? [] : ['<rootDir>/test/helpers/test-environment.ts'],
    moduleNameMapper: { '^src/(.*)$': '<rootDir>/src/$1' },
    transform: { '^.+\\.tsx?$': 'ts-jest' },
    testMatch: [suite === 'e2e' ? '**/*.e2e-spec.ts' : '**/*.spec.ts'],
  })),
};

export default config;
