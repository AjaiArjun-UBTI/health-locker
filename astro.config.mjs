// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import vercel from '@astrojs/vercel';

// Vercel sets VERCEL during its builds; everywhere else (local, tests, other hosts) uses Node.
const onVercel = Boolean(process.env.VERCEL);

// https://astro.build/config
export default defineConfig({
  output: 'server',
  adapter: onVercel ? vercel() : node({ mode: 'standalone', bodySizeLimit: 11 * 1024 * 1024 }),
  security: {
    allowedDomains: [
      { hostname: 'localhost', protocol: 'http' },
      { hostname: '127.0.0.1', protocol: 'http' },
      { hostname: '**.vercel.app', protocol: 'https' },
    ],
  },
});
