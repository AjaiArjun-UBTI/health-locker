import type { APIRoute } from 'astro';

export const POST: APIRoute = async ({ locals, redirect }) => {
  if (!locals.supabase) return redirect('/setup/', 303);
  const { error } = await locals.supabase.auth.signOut({ scope: 'local' });
  if (error) return new Response('Sign out failed. Please return to Account and try again.', { status: 503 });
  return redirect('/login/', 303);
};
