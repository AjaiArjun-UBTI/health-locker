import { fileTypeFromBuffer } from 'file-type';
import type { ReportType } from './database.ts';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif';
export const REPORT_TYPES: Record<ReportType, string> = {
  prescription: 'Prescription',
  'lab-report': 'Lab report',
  other: 'Other medical report',
};
export const BUCKET = 'medical-reports';

export class InputError extends Error {}

export function text(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

export function memberName(value: string): string {
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new InputError('Enter a family member name between 1 and 80 characters.');
  }
  return name;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function isoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000') &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export function reportMetadata(form: FormData): { personId: string; date: string; type: ReportType } {
  const personId = text(form, 'person');
  const date = text(form, 'date');
  const type = text(form, 'type');
  if (!isUuid(personId)) throw new InputError('Choose a family member.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000') ||
      Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    throw new InputError('Enter a valid report date.');
  }
  if (type !== 'prescription' && type !== 'lab-report' && type !== 'other') {
    throw new InputError('Choose a valid report type.');
  }
  return { personId, date, type };
}

const extensions: Record<string, readonly string[]> = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'image/heic': ['heic', 'heif'],
  'image/heif': ['heic', 'heif'],
};

export async function validateFile(value: FormDataEntryValue | null) {
  if (!(value instanceof File) || value.size === 0) {
    throw new InputError('Choose a non-empty PDF or image.');
  }
  if (value.size > MAX_FILE_BYTES) throw new InputError('Reports must be 10 MB or smaller.');
  const bytes = new Uint8Array(await value.arrayBuffer());
  let detected;
  try {
    detected = await fileTypeFromBuffer(bytes);
  } catch (error) {
    if (error instanceof Error && error.name === 'EndOfStreamError') {
      throw new InputError('The document is incomplete or invalid. Choose another PDF or image.');
    }
    throw error;
  }
  const extension = value.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (!detected || !extensions[detected.mime]?.includes(extension) ||
      (value.type && value.type !== 'application/octet-stream' && value.type !== detected.mime)) {
    throw new InputError('Only PDF, JPG, PNG, WebP, GIF, or HEIC/HEIF files with matching contents and extensions are accepted.');
  }
  const fileName = [...value.name.replace(/[/\\\u0000-\u001f\u007f]/g, '_')].slice(-200).join('');
  return { bytes, mime: detected.mime, extension, fileName };
}

export async function readForm(request: Request, limit = 16 * 1024): Promise<FormData> {
  const length = Number(request.headers.get('content-length'));
  if (length > limit) throw new InputError('The submitted form is too large. Reports must be 10 MB or smaller.');
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('The submitted form is empty.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new InputError('The submitted form is too large. Reports must be 10 MB or smaller.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return await new Response(body, {
      headers: { 'Content-Type': request.headers.get('content-type') ?? '' },
    }).formData();
  } catch (error) {
    if (error instanceof TypeError) throw new InputError('The submitted form could not be read. Please try again.');
    throw error;
  }
}
