import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Member, Report, ReportType } from './database.ts';
import { BUCKET, InputError, reportMetadata, validateFile } from './validation.ts';

type Client = SupabaseClient<Database>;

export async function listMembers(client: Client) {
  const members: Member[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client.from('locker_family_members').select('*')
      .order('name').order('id').range(offset, offset + 999);
    if (error) throw new Error('Unable to load family members. Check the Supabase setup and try again.');
    members.push(...data);
    if (data.length < 1000) return members;
  }
}

export async function addMember(client: Client, ownerId: string, name: string) {
  const { error } = await client.from('locker_family_members').insert({ owner_id: ownerId, name });
  if (error?.code === '23505') throw new InputError('A family member with that name already exists.');
  if (error) throw new Error('Unable to add this family member. Check the Supabase setup and try again.');
}

export type ReportFilters = { personId?: string; type?: ReportType; from?: string; to?: string };

export async function listReports(client: Client, filters: ReportFilters = {}) {
  const reports: Report[] = [];
  for (let offset = 0; ; offset += 1000) {
    let query = client.from('locker_reports').select('*')
      .order('report_date', { ascending: false }).order('created_at', { ascending: false }).order('id')
      .range(offset, offset + 999);
    if (filters.personId) query = query.eq('person_id', filters.personId);
    if (filters.type) query = query.eq('report_type', filters.type);
    if (filters.from) query = query.gte('report_date', filters.from);
    if (filters.to) query = query.lte('report_date', filters.to);
    const { data, error } = await query;
    if (error) throw new Error('Unable to load reports. Check the Supabase setup and try again.');
    reports.push(...data);
    if (data.length < 1000) return reports;
  }
}

export async function saveReport(client: Client, ownerId: string, form: FormData) {
  const { personId, date, type } = reportMetadata(form);
  const { data: member, error: memberError } = await client.from('locker_family_members')
    .select('id').eq('id', personId).maybeSingle();
  if (memberError) throw new Error('Unable to verify the family member. Please try again.');
  if (!member) throw new InputError('Choose a family member from your own locker.');
  const file = await validateFile(form.get('report'));
  const id = crypto.randomUUID();
  const path = `${ownerId}/${id}.${file.extension}`;
  const { error: uploadError } = await client.storage.from(BUCKET).upload(path, file.bytes, {
    contentType: file.mime,
    upsert: false,
  });
  if (uploadError) throw new Error('The document could not be uploaded. Check your connection, storage quota, and bucket setup, then try again.');
  const { error: insertError } = await client.from('locker_reports').insert({
    id,
    owner_id: ownerId,
    person_id: personId,
    report_date: date,
    report_type: type,
    file_name: file.fileName,
    storage_path: path,
    mime_type: file.mime,
    file_size: file.bytes.byteLength,
  });
  if (insertError) {
    const { error: cleanupError } = await client.storage.from(BUCKET).remove([path]);
    if (cleanupError) {
      throw new Error(`Saving the report could not be confirmed, and its uploaded file could not be removed. Check Reports before retrying. If absent, ask the project administrator to remove the unlinked file ${path}.`);
    }
    throw new Error('The report details could not be saved. Its uploaded file was removed. Please try again.');
  }
  return personId;
}

export async function getReport(client: Client, id: string) {
  const { data, error } = await client.from('locker_reports').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error('Unable to load this report. Please try again.');
  return data;
}

export async function updateReport(client: Client, id: string, form: FormData) {
  const { personId, date, type } = reportMetadata(form);
  const { data, error } = await client.from('locker_reports')
    .update({ person_id: personId, report_date: date, report_type: type })
    .eq('id', id).select('id');
  if (error?.code === '23503') throw new InputError('Choose a family member from your own locker.');
  if (error) throw new Error('Unable to update this report. Please try again.');
  if (!data?.length) throw new InputError('Report not found in your locker.');
  return personId;
}

export async function deleteReport(client: Client, id: string) {
  const { data, error } = await client.from('locker_reports').delete().eq('id', id).select('storage_path');
  if (error) throw new Error('Unable to delete this report. Please try again.');
  if (!data?.length) throw new InputError('Report not found in your locker.');
  const { error: removeError } = await client.storage.from(BUCKET).remove([data[0].storage_path]);
  if (removeError) {
    throw new Error(`The report was deleted, but its file could not be removed. Ask the project administrator to remove ${data[0].storage_path}.`);
  }
}

export async function renameMember(client: Client, id: string, name: string) {
  const { data, error } = await client.from('locker_family_members').update({ name }).eq('id', id).select('id');
  if (error?.code === '23505') throw new InputError('A family member with that name already exists.');
  if (error) throw new Error('Unable to rename this family member. Please try again.');
  if (!data?.length) throw new InputError('Family member not found in your locker.');
}

export async function deleteMember(client: Client, id: string) {
  const { data, error } = await client.from('locker_family_members').delete().eq('id', id).select('id');
  if (error?.code === '23503') {
    throw new InputError('Delete this family member\'s reports first, then remove the member.');
  }
  if (error) throw new Error('Unable to remove this family member. Please try again.');
  if (!data?.length) throw new InputError('Family member not found in your locker.');
}

export function errorMessage(error: unknown): string {
  if (error instanceof InputError || error instanceof Error) return error.message;
  return 'An unexpected error occurred. Please try again.';
}
