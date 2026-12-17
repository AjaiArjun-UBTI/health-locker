-- Run once in the NEW project's SQL Editor. No service-role key is needed by the app.
begin;

create table public.locker_family_members (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);
create unique index locker_member_name_per_owner
  on public.locker_family_members (owner_id, lower(name));

create table public.locker_reports (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  person_id uuid not null,
  report_date date not null check (report_date between date '0001-01-01' and date '9999-12-31'),
  report_type text not null check (report_type in ('prescription', 'lab-report', 'other')),
  file_name text not null check (char_length(file_name) between 1 and 200),
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif')),
  file_size integer not null check (file_size between 1 and 10485760),
  created_at timestamptz not null default now(),
  foreign key (person_id, owner_id) references public.locker_family_members(id, owner_id),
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
  ))
);
create index locker_reports_owner_person_date
  on public.locker_reports (owner_id, person_id, report_date desc);

alter table public.locker_family_members enable row level security;
alter table public.locker_reports enable row level security;
revoke all on public.locker_family_members, public.locker_reports from anon, authenticated;
grant select, insert on public.locker_family_members, public.locker_reports to authenticated;

create policy "Read own family" on public.locker_family_members
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Add own family" on public.locker_family_members
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "Read own reports" on public.locker_reports
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "Add own reports" on public.locker_reports
  for insert to authenticated with check (owner_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'medical-reports', 'medical-reports', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
);

create policy "Upload own medical files" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'medical-reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.extension(name) in ('pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif')
  );
create policy "Read own medical files" on storage.objects
  for select to authenticated using (
    bucket_id = 'medical-reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
-- Only unlinked uploads can be removed, to compensate for a failed metadata insert.
create policy "Clean up own unlinked medical files" on storage.objects
  for delete to authenticated using (
    bucket_id = 'medical-reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (select 1 from public.locker_reports r where r.storage_path = name)
  );

commit;
