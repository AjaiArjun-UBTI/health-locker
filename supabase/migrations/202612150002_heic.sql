-- Run once AFTER the existing locker and manage migrations.
begin;

alter table public.locker_reports
  drop constraint if exists locker_reports_mime_type_check,
  drop constraint if exists locker_reports_check;

alter table public.locker_reports
  add constraint locker_reports_mime_type_check
    check (mime_type in (
      'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'image/heic', 'image/heif'
    )),
  add constraint locker_reports_check
    check (storage_path ~ (
      '^' || owner_id::text || '/' || id::text ||
      case mime_type
        when 'application/pdf' then '\.pdf$'
        when 'image/jpeg' then '\.(jpg|jpeg)$'
        when 'image/png' then '\.png$'
        when 'image/webp' then '\.webp$'
        when 'image/gif' then '\.gif$'
        when 'image/heic' then '\.(heic|heif)$'
        when 'image/heif' then '\.(heic|heif)$'
      end
    ));

update storage.buckets
set allowed_mime_types = array[
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'image/heic', 'image/heif'
]
where id = 'medical-reports';

drop policy if exists "Upload own medical files" on storage.objects;
create policy "Upload own medical files" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'medical-reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.extension(name) in ('pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif')
  );

commit;
