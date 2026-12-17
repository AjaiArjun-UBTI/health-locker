-- Run in SQL Editor AFTER the migration, on the separate development project.
-- All test users/rows are rolled back. No actual medical files are uploaded.
begin;
-- The fixture below changes only transactional object metadata, never physical files.
set local "storage.allow_delete_query" = 'true';

select set_config('locker.test_owner', gen_random_uuid()::text, true);
select set_config('locker.test_other', gen_random_uuid()::text, true);
select set_config('locker.test_member', gen_random_uuid()::text, true);
select set_config('locker.test_report', gen_random_uuid()::text, true);

insert into auth.users (id)
values (current_setting('locker.test_owner')::uuid), (current_setting('locker.test_other')::uuid);

set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('locker.test_owner'), true);

insert into public.locker_family_members (id, owner_id, name)
values (current_setting('locker.test_member')::uuid, auth.uid(), 'Ownership test');

insert into public.locker_reports (
  id, owner_id, person_id, report_date, report_type, file_name, storage_path, mime_type, file_size
) values (
  current_setting('locker.test_report')::uuid, auth.uid(),
  current_setting('locker.test_member')::uuid, '2026-12-11', 'lab-report',
  'test.pdf', auth.uid()::text || '/' || current_setting('locker.test_report') || '.pdf',
  'application/pdf', 100
);

do $$
begin
  if (select count(*) from public.locker_reports) <> 1 then
    raise exception 'Owner cannot read own report';
  end if;
end $$;

-- Transactional metadata-only fixture; rollback leaves no storage records behind.
insert into storage.objects (bucket_id, name)
values ('medical-reports', auth.uid()::text || '/ownership-test.pdf');
delete from storage.objects
where bucket_id = 'medical-reports' and name = auth.uid()::text || '/ownership-test.pdf';
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'medical-reports'
      and name = auth.uid()::text || '/ownership-test.pdf') then
    raise exception 'Owner cannot clean up an unlinked upload';
  end if;
end $$;
insert into storage.objects (bucket_id, name)
values ('medical-reports', auth.uid()::text || '/ownership-test.pdf');

select set_config('request.jwt.claim.sub', current_setting('locker.test_other'), true);

do $$
begin
  update public.locker_family_members set name = 'Hijacked';
  if found then raise exception 'Another account can rename someone else''s member'; end if;
  update public.locker_reports set report_type = 'other';
  if found then raise exception 'Another account can edit someone else''s report'; end if;
  delete from public.locker_reports;
  if found then raise exception 'Another account can delete someone else''s report'; end if;
  delete from public.locker_family_members;
  if found then raise exception 'Another account can delete someone else''s member'; end if;
end $$;

do $$
declare candidate uuid := gen_random_uuid();
begin
  if exists (select 1 from public.locker_family_members) or exists (select 1 from public.locker_reports) then
    raise exception 'Another account can read private rows';
  end if;
  if exists (select 1 from storage.objects where bucket_id = 'medical-reports') then
    raise exception 'Another account can read private storage objects';
  end if;
  begin
    insert into storage.objects (bucket_id, name)
    values ('medical-reports', current_setting('locker.test_owner') || '/forbidden.pdf');
    raise exception 'Another account can upload to someone else''s folder';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.locker_family_members (owner_id, name)
    values (current_setting('locker.test_owner')::uuid, 'Forbidden');
    raise exception 'Another account can insert rows owned by someone else';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.locker_reports (
      id, owner_id, person_id, report_date, report_type, file_name, storage_path, mime_type, file_size
    ) values (
      candidate, auth.uid(), current_setting('locker.test_member')::uuid,
      '2026-12-11', 'lab-report', 'test.pdf',
      auth.uid()::text || '/' || candidate::text || '.pdf', 'application/pdf', 100
    );
    raise exception 'Another account can attach a report to someone else''s family';
  exception when foreign_key_violation then null;
  end;
end $$;

reset role;
do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'medical-reports' and public = false and file_size_limit = 10485760
      and allowed_mime_types @> array['image/heic', 'image/heif']
  ) then raise exception 'Private 10 MB bucket is missing'; end if;
end $$;
set local role anon;
do $$
begin
  begin
    perform id from public.locker_reports;
    raise exception 'Anonymous users can read reports';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
