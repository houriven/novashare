begin;
-- Requires the existing public.novashare_is_admin() function from 05-admin.sql.
create or replace function public.ns_image_is_admin() returns boolean language sql stable security definer set search_path='' as $$ select coalesce(public.novashare_is_admin(),false) and auth.uid() is not null $$;
revoke all on function public.ns_image_is_admin() from public,anon,authenticated;
grant execute on function public.ns_image_is_admin() to anon,authenticated;
create table if not exists public.image_posts (
 id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete set null,
 mode text not null check (mode in ('external','original')),
 title text not null check (char_length(trim(title)) between 1 and 300),
 author text not null check (char_length(trim(author)) between 1 and 100),
 description text not null default '' check (char_length(description)<=2000),
 category text not null default '其他' check (char_length(category) between 1 and 60),
 tags text[] not null default '{}' check (cardinality(tags)<=12 and char_length(array_to_string(tags,','))<=600),
 source_url text check (source_url is null or (source_url ~ '^https://' and char_length(source_url)<=2000)),
 preview_url text check (preview_url is null or (preview_url ~ '^https://' and char_length(preview_url)<=2000)),
 storage_path text unique,
 rights_confirmed boolean not null check (rights_confirmed),
 status text not null default 'draft' check (status in ('draft','checking','review','rejected','published','hidden')),
 created_at timestamptz not null default now(),
 check ((mode='external' and source_url is not null and storage_path is null) or (mode='original' and source_url is null and preview_url is null and storage_path is not null))
);
create index if not exists ns_image_status_idx on public.image_posts(status,created_at desc);
create index if not exists ns_image_owner_idx on public.image_posts(user_id,created_at desc);
create or replace function public.ns_image_prepare() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.user_id is distinct from auth.uid() or new.user_id is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Sign in required'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 765));
 if (select count(*) from public.image_posts where user_id=new.user_id and created_at > now()-interval '1 day')>=10 then raise exception 'Daily image submission limit reached'; end if;
 if new.mode='original' then
  new.storage_path := new.user_id::text || '/' || new.id::text || '/image';
  select coalesce(nullif(trim(nickname),''),'新成员') into new.author from public.profiles where id=new.user_id;
  new.author := coalesce(new.author,'新成员');
  new.status := 'draft';
 else new.status := 'review'; end if;
 return new;
end $$;
revoke all on function public.ns_image_prepare() from public, anon, authenticated;
drop trigger if exists ns_image_prepare on public.image_posts;
create trigger ns_image_prepare before insert on public.image_posts for each row execute function public.ns_image_prepare();
alter table public.image_posts enable row level security;
revoke all on public.image_posts from public, anon, authenticated;
grant select on public.image_posts to anon,authenticated;
grant insert(id,user_id,mode,title,author,description,category,tags,source_url,preview_url,rights_confirmed) on public.image_posts to authenticated;
grant update(title,author,description,category,tags,status) on public.image_posts to authenticated;
grant delete on public.image_posts to authenticated;
grant select,update on public.image_posts to service_role;
drop policy if exists ns_image_read on public.image_posts;
create policy ns_image_read on public.image_posts for select to anon,authenticated using (status='published' or user_id=(select auth.uid()) or (select public.ns_image_is_admin()));
drop policy if exists ns_image_insert on public.image_posts;
create policy ns_image_insert on public.image_posts for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and status in ('draft','review'));
drop policy if exists ns_image_admin_update on public.image_posts;
create policy ns_image_admin_update on public.image_posts for update to authenticated using ((select public.ns_image_is_admin())) with check ((select public.ns_image_is_admin()));
drop policy if exists ns_image_admin_delete on public.image_posts;
create policy ns_image_admin_delete on public.image_posts for delete to authenticated using ((select public.ns_image_is_admin()));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values ('novashare-images','novashare-images',false,5242880,array['image/jpeg','image/png','image/webp']) on conflict(id) do nothing;
-- Refuse to silently use a pre-existing public bucket.
do $$ begin if exists(select 1 from storage.buckets where id='novashare-images' and (public or file_size_limit is distinct from 5242880::bigint or allowed_mime_types is distinct from array['image/jpeg','image/png','image/webp'])) then raise exception 'novashare-images bucket configuration mismatch'; end if; end $$;
drop policy if exists ns_image_storage_read on storage.objects;
create policy ns_image_storage_read on storage.objects for select to anon,authenticated using (bucket_id='novashare-images' and exists(select 1 from public.image_posts p where p.storage_path=storage.objects.name and (p.status='published' or p.user_id=(select auth.uid()) or (select public.ns_image_is_admin()))));
drop policy if exists ns_image_storage_insert on storage.objects;
create policy ns_image_storage_insert on storage.objects for insert to authenticated with check (bucket_id='novashare-images' and exists(select 1 from public.image_posts p where p.storage_path=storage.objects.name and p.user_id=(select auth.uid()) and p.status='draft'));
drop policy if exists ns_image_storage_delete on storage.objects;
create policy ns_image_storage_delete on storage.objects for delete to authenticated using (bucket_id='novashare-images' and (select public.ns_image_is_admin()));
-- Restrictive guards also protect this bucket if existing broad permissive policies exist.
drop policy if exists ns_image_storage_read_guard on storage.objects;
create policy ns_image_storage_read_guard on storage.objects as restrictive for select to anon,authenticated using (bucket_id<>'novashare-images' or exists(select 1 from public.image_posts p where p.storage_path=storage.objects.name and (p.status='published' or p.user_id=(select auth.uid()) or (select public.ns_image_is_admin()))));
drop policy if exists ns_image_storage_insert_guard on storage.objects;
create policy ns_image_storage_insert_guard on storage.objects as restrictive for insert to anon,authenticated with check (bucket_id<>'novashare-images' or exists(select 1 from public.image_posts p where p.storage_path=storage.objects.name and p.user_id=(select auth.uid()) and p.status='draft'));
drop policy if exists ns_image_storage_update_guard on storage.objects;
create policy ns_image_storage_update_guard on storage.objects as restrictive for update to anon,authenticated using (bucket_id<>'novashare-images') with check (bucket_id<>'novashare-images');
drop policy if exists ns_image_storage_delete_guard on storage.objects;
create policy ns_image_storage_delete_guard on storage.objects as restrictive for delete to anon,authenticated using (bucket_id<>'novashare-images' or (select public.ns_image_is_admin()));
-- No client UPDATE policy for objects; audited images cannot be silently replaced.
create table if not exists public.image_comments (
 id uuid primary key default gen_random_uuid(), image_id uuid not null references public.image_posts(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade, body text not null check(char_length(trim(body)) between 1 and 2000), created_at timestamptz not null default now()
);
create index if not exists ns_image_comment_idx on public.image_comments(image_id,created_at);
alter table public.image_comments enable row level security;
revoke all on public.image_comments from public,anon,authenticated;
grant select on public.image_comments to anon,authenticated;
grant insert(image_id,user_id,body) on public.image_comments to authenticated;
grant delete on public.image_comments to authenticated;
drop policy if exists ns_image_comment_read on public.image_comments;
create policy ns_image_comment_read on public.image_comments for select to anon,authenticated using (exists(select 1 from public.image_posts p where p.id=image_comments.image_id and p.status='published') or (select public.ns_image_is_admin()));
drop policy if exists ns_image_comment_insert on public.image_comments;
create policy ns_image_comment_insert on public.image_comments for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and exists(select 1 from public.image_posts p where p.id=image_comments.image_id and p.status='published'));
drop policy if exists ns_image_comment_delete on public.image_comments;
create policy ns_image_comment_delete on public.image_comments for delete to authenticated using (user_id=(select auth.uid()) or (select public.ns_image_is_admin()));
commit;
