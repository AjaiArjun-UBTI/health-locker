-- Run once AFTER 202612110001_locker.sql. Lets owners edit and delete their own data.
begin;

-- Only descriptive columns are editable; ownership, file and path columns stay immutable.
grant update (name) on public.locker_family_members to authenticated;
grant update (person_id, report_date, report_type) on public.locker_reports to authenticated;
grant delete on public.locker_family_members, public.locker_reports to authenticated;

create policy "Rename own family" on public.locker_family_members
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Remove own family" on public.locker_family_members
  for delete to authenticated using (owner_id = (select auth.uid()));
create policy "Edit own reports" on public.locker_reports
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "Remove own reports" on public.locker_reports
  for delete to authenticated using (owner_id = (select auth.uid()));

-- A family member with reports cannot be removed (the existing composite foreign key
-- has no cascade), so delete the reports first. Deleting a report row unlinks its file,
-- which the existing "Clean up own unlinked medical files" policy then lets the owner remove.

commit;
