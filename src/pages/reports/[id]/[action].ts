import type { APIRoute } from 'astro';
import { deleteReport, errorMessage } from '../../../lib/locker';
import { BUCKET, InputError, isUuid } from '../../../lib/validation';

const SIGNED_URL_SECONDS = 60;

export const POST: APIRoute = async ({ locals, params, redirect }) => {
  const { id, action } = params;
  const client = locals.supabase;
  if (!client || !locals.user) return new Response('Please sign in to access this report.', { status: 401 });
  if (!id || !isUuid(id) || action !== 'delete') return new Response('Report not found.', { status: 404 });
  try {
    await deleteReport(client, id);
  } catch (cause) {
    return new Response(errorMessage(cause), { status: cause instanceof InputError ? 404 : 503 });
  }
  return redirect('/reports/?deleted=1', 303);
};

export const GET: APIRoute = async ({ locals, params }) => {
  const { id, action } = params;
  const client = locals.supabase;
  if (!client || !locals.user) return new Response('Please sign in to access this report.', { status: 401 });
  if (!id || !isUuid(id) || (action !== 'open' && action !== 'download')) {
    return new Response('Report not found.', { status: 404 });
  }
  const { data: report, error } = await client.from('locker_reports').select('*').eq('id', id).maybeSingle();
  if (error) return new Response('Unable to load this report. Please try again.', { status: 503 });
  if (!report) return new Response('Report not found in your locker.', { status: 404 });
  // The row lookup above runs under RLS; the signed URL is only issued if storage RLS also allows it.
  const { data, error: signError } = await client.storage
    .from(BUCKET)
    .createSignedUrl(report.storage_path, SIGNED_URL_SECONDS, action === 'download' ? { download: report.file_name } : undefined);
  if (signError || !data?.signedUrl) {
    return new Response('The document is currently unavailable. Please try again or contact the project administrator.', { status: 503 });
  }
  return new Response(null, {
    status: 303,
    headers: { Location: data.signedUrl, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
};
