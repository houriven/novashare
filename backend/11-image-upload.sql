begin;
-- Run after 06-images.sql and 10-social.sql. Preserve existing records.
-- Remove only the old mode/source/storage mutual-exclusion check.
do $$ declare c record; begin
 if to_regclass('public.image_posts') is null then raise exception 'Run 06-images.sql first'; end if;
 if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='image_posts' and column_name='author_url') or to_regclass('public.creator_follows') is null then raise exception 'Run 10-social.sql first (after prerequisites)'; end if;
 for c in select conname from pg_constraint where conrelid='public.image_posts'::regclass and contype='c' and pg_get_constraintdef(oid) like '%mode%' and pg_get_constraintdef(oid) like '%source_url%' and pg_get_constraintdef(oid) like '%storage_path%' loop
 execute format('alter table public.image_posts drop constraint %I',c.conname);
 end loop;
end $$;
alter table public.image_posts drop constraint if exists ns_image_source_storage_check;
alter table public.image_posts add constraint ns_image_source_storage_check check (
 (mode='external' and source_url is not null and (storage_path is null or preview_url is null)) or
 (mode='original' and source_url is null and preview_url is null and storage_path is not null)
);
create or replace function public.ns_image_prepare() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.user_id is distinct from auth.uid() or new.user_id is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Sign in required'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text,765));
 if (select count(*) from public.image_posts where user_id=new.user_id and created_at>now()-interval '1 day')>=10 then raise exception 'Daily image submission limit reached'; end if;
 new.storage_path := new.user_id::text || '/' || new.id::text || '/image';
 new.preview_url := null;
 new.status := 'draft';
 if new.mode='original' then
  select coalesce(nullif(trim(nickname),''),'新成员') into new.author from public.profiles where id=new.user_id;
  new.author := coalesce(new.author,'新成员');
 end if;
 return new;
end $$;
create or replace function public.ns_image_require_preview() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.storage_path is not null then
  if new.status='published' and not exists(select 1 from storage.objects where bucket_id='novashare-images' and name=new.storage_path) then raise exception 'Image file missing'; end if;
 elsif new.mode='external' and nullif(trim(new.preview_url),'') is null then
  if tg_op='INSERT' then raise exception 'Image upload required'; end if;
  if new.status='published' or new.preview_url is distinct from old.preview_url then raise exception 'External image requires a preview'; end if;
 end if;
 return new;
end $$;
-- Name sorts after ns_image_prepare; insert trigger sees assigned storage_path.
drop trigger if exists ns_image_require_preview on public.image_posts;
create trigger ns_image_require_preview before insert or update of preview_url,status on public.image_posts for each row execute function public.ns_image_require_preview();
revoke all on function public.ns_image_require_preview() from public,anon,authenticated;
commit;
