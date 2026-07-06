// jest.config.js
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.ts'],
  globalSetup: './src/__tests__/globalSetup.ts',
  setupFilesAfterEnv: ['./src/__tests__/setup.ts'],
  testTimeout: 30000,
};
