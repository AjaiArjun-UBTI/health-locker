import type { APIRoute } from 'astro';

export const GET: APIRoute = async ({ url, locals, redirect }) => {
  const code = url.searchParams.get('code');
  if (!code || !locals.supabase) return redirect('/login/?error=confirmation', 303);
  const { error } = await locals.supabase.auth.exchangeCodeForSession(code);
  return redirect(error ? '/login/?error=confirmation' : '/family/', 303);
};
