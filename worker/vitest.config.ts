import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './wrangler.toml' },
      miniflare: {
        bindings: {
          CG_API_KEY: 'test-cg-key',
          RPC_URL: 'https://rpc.test.invalid',
          TREASURY_WALLET: 'US517G5965aydkZ46HS38QLi7UQiSojurfbQfKCELFx',
        },
      },
    }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
  },
})
