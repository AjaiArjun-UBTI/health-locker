import { createServerClient, parseCookieHeader } from '@supabase/ssr';
import process from 'node:process';
import type { AstroCookies } from 'astro';
import type { Database } from './database.ts';

export function supabaseConfig() {
  const url = process.env.PUBLIC_SUPABASE_URL ?? import.meta.env.PUBLIC_SUPABASE_URL;
  const key = process.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' &&
        !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname))) {
      return null;
    }
    if (!key.startsWith('sb_publishable_')) {
      const payload = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8'));
      if (payload.role !== 'anon') return null;
    }
    return { url, key };
  } catch {
    return null;
  }
}

export function serverClient(request: Request, cookies: AstroCookies) {
  const config = supabaseConfig();
  if (!config) return null;
  return createServerClient<Database>(config.url, config.key, {
    cookies: {
      getAll: () => parseCookieHeader(request.headers.get('cookie') ?? '')
        .map(({ name, value }) => ({ name, value: cookies.get(name)?.value ?? value ?? '' })),
      setAll: (values) => {
        for (const { name, value, options } of values) {
          cookies.set(name, value, {
            ...options,
            httpOnly: true,
            secure: new URL(request.url).protocol === 'https:',
            sameSite: 'lax',
            path: '/',
          });
        }
      },
    },
  });
}
