-- Optional external video cover storage. Original uploads reuse existing private bucket.
-- Run after 05-admin.sql. Public cover images are uploaded only by administrators.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('novashare-external-covers','novashare-external-covers',true,1000000,array['image/jpeg']) on conflict(id) do nothing;
do $$ begin if exists(select 1 from storage.buckets where id='novashare-external-covers' and (not public or file_size_limit is distinct from 1000000::bigint or allowed_mime_types is distinct from array['image/jpeg'])) then raise exception 'External cover bucket configuration mismatch'; end if;end $$;
create or replace function public.ns_external_cover_capacity() returns boolean language sql stable security definer set search_path='' as $$ select count(*)<30 from storage.objects where bucket_id='novashare-external-covers' $$;
revoke all on function public.ns_external_cover_capacity() from public,anon,authenticated;
grant execute on function public.ns_external_cover_capacity() to authenticated;
drop policy if exists ns_ec_insert on storage.objects;
create policy ns_ec_insert on storage.objects for insert to authenticated with check(bucket_id='novashare-external-covers' and public.novashare_is_admin() and public.ns_external_cover_capacity() and name ~ '^[0-9a-f-]{36}\.jpg$');
drop policy if exists ns_ec_insert_guard on storage.objects;
create policy ns_ec_insert_guard on storage.objects as restrictive for insert to authenticated with check(bucket_id<>'novashare-external-covers' or (public.novashare_is_admin() and public.ns_external_cover_capacity() and name ~ '^[0-9a-f-]{36}\.jpg$'));
drop policy if exists ns_ec_anon_guard on storage.objects;
create policy ns_ec_anon_guard on storage.objects as restrictive for insert to anon with check(bucket_id<>'novashare-external-covers');
drop policy if exists ns_ec_update_guard on storage.objects;
create policy ns_ec_update_guard on storage.objects as restrictive for update to anon,authenticated using(bucket_id<>'novashare-external-covers') with check(bucket_id<>'novashare-external-covers');
drop policy if exists ns_ec_admin_read on storage.objects;
create policy ns_ec_admin_read on storage.objects for select to authenticated using(bucket_id='novashare-external-covers' and public.novashare_is_admin());
drop policy if exists ns_ec_delete on storage.objects;
create policy ns_ec_delete on storage.objects for delete to authenticated using(bucket_id='novashare-external-covers' and public.novashare_is_admin());
drop policy if exists ns_ec_delete_guard on storage.objects;
create policy ns_ec_delete_guard on storage.objects as restrictive for delete to anon,authenticated using(bucket_id<>'novashare-external-covers' or public.novashare_is_admin());
commit;
