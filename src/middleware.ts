import { defineMiddleware } from 'astro:middleware';
import { serverClient } from './lib/supabase';

function isSameOriginWrite(request: Request, expectedOrigin: string) {
  const origin = request.headers.get('origin');
  if (origin && origin !== 'null') {
    try {
      return new URL(origin).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  return request.headers.get('sec-fetch-site') === 'same-origin';
}

export const onRequest = defineMiddleware(async (context, next) => {
  const path = context.url.pathname.replace(/\/+$/, '') || '/';
  const privateRoute = ['/family', '/reports', '/upload'].some(
    (route) => path === route || path.startsWith(`${route}/`),
  ) || path === '/auth/signout';
  context.locals.supabase = null;
  context.locals.user = null;

  if (context.request.method === 'POST' &&
      !isSameOriginWrite(context.request, context.url.origin)) {
    return new Response('This form must be submitted from the same site.', { status: 403 });
  }

  const client = serverClient(context.request, context.cookies);
  context.locals.supabase = client;
  if (privateRoute && !client) return context.redirect('/setup/', 303);
  if (client && !path.startsWith('/auth/callback')) {
    const { data: { user }, error } = await client.auth.getUser();
    if (error && error.name !== 'AuthSessionMissingError' && error.status !== 401 && error.status !== 403) {
      return new Response('Unable to verify your sign-in. Please try again shortly.', {
        status: 503,
        headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    context.locals.user = user;
  }
  if (privateRoute && !context.locals.user) return context.redirect('/login/', 303);

  const response = await next();
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  return response;
});
