begin;
-- Requires 05, 06, 07, 08 and 09 migrations.
alter table public.image_posts add column if not exists author_url text check (author_url is null or (author_url ~ '^https://' and char_length(author_url)<=2000));
grant insert(author_url), update(preview_url,author_url) on public.image_posts to authenticated;
drop policy if exists ns_social_image_update_guard on public.image_posts;
create policy ns_social_image_update_guard on public.image_posts as restrictive for update to authenticated using ((select public.ns_image_is_admin())) with check ((select public.ns_image_is_admin()));
-- Existing records without previews remain editable; new submissions and publication require a preview.
create or replace function public.ns_image_require_preview() returns trigger language plpgsql set search_path='' as $$
begin
 if new.mode='external' and (new.preview_url is null or trim(new.preview_url)='') then
  if tg_op='INSERT' then raise exception 'External image requires an authorized preview'; end if;
  if new.status='published' or new.preview_url is distinct from old.preview_url then raise exception 'External image requires an authorized preview'; end if;
 end if;
 return new;
end $$;
drop trigger if exists ns_image_require_preview on public.image_posts;
create trigger ns_image_require_preview before insert or update of preview_url,status on public.image_posts for each row execute function public.ns_image_require_preview();
create table if not exists public.creator_follows (
 follower_id uuid not null references public.profiles(id) on delete cascade,
 creator_id uuid not null references public.profiles(id) on delete cascade,
 created_at timestamptz not null default now(), primary key(follower_id,creator_id), check(follower_id<>creator_id)
);
create index if not exists ns_follow_creator_idx on public.creator_follows(creator_id);
alter table public.creator_follows enable row level security;
revoke all on public.creator_follows from public,anon,authenticated;
grant select,delete on public.creator_follows to authenticated;
grant insert(follower_id,creator_id) on public.creator_follows to authenticated;
drop policy if exists ns_follow_own on public.creator_follows;
create policy ns_follow_own on public.creator_follows for all to authenticated using (follower_id=(select auth.uid())) with check (follower_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false');
create or replace function public.ns_creator_counts(p_id uuid) returns table(followers bigint,following bigint) language sql stable security definer set search_path='' as $$ select (select count(*) from public.creator_follows where creator_id=p_id),(select count(*) from public.creator_follows where follower_id=p_id) $$;
revoke all on function public.ns_creator_counts(uuid) from public,anon,authenticated;
grant execute on function public.ns_creator_counts(uuid) to anon,authenticated;
create table if not exists public.content_reactions (
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null check(kind in ('video','image','article')),
 content_id uuid not null,
 action text not null check(action in ('like','save')),
 created_at timestamptz not null default now(), primary key(user_id,kind,content_id,action)
);
alter table public.content_reactions enable row level security;
revoke all on public.content_reactions from public,anon,authenticated;
grant select,delete on public.content_reactions to authenticated;
grant insert(user_id,kind,content_id,action) on public.content_reactions to authenticated;
drop policy if exists ns_reaction_read on public.content_reactions;
create policy ns_reaction_read on public.content_reactions for select to authenticated using(user_id=(select auth.uid()));
drop policy if exists ns_reaction_delete on public.content_reactions;
create policy ns_reaction_delete on public.content_reactions for delete to authenticated using(user_id=(select auth.uid()));
drop policy if exists ns_reaction_insert on public.content_reactions;
create policy ns_reaction_insert on public.content_reactions for insert to authenticated with check(user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and ((kind='video' and exists(select 1 from public.videos v where v.id=content_id)) or (kind='image' and exists(select 1 from public.image_posts p where p.id=content_id and p.status='published')) or (kind='article' and exists(select 1 from public.article_posts p where p.id=content_id and p.status='published'))));
-- Publicly visible avatar, private bucket with short signed URLs; fixed filename per account.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('novashare-avatars','novashare-avatars',false,262144,array['image/jpeg']) on conflict(id) do nothing;
do $$ begin if exists(select 1 from storage.buckets where id='novashare-avatars' and (public or file_size_limit is distinct from 262144::bigint or allowed_mime_types is distinct from array['image/jpeg'])) then raise exception 'Avatar bucket configuration mismatch'; end if; end $$;
drop policy if exists ns_avatar_read on storage.objects;
create policy ns_avatar_read on storage.objects for select to anon,authenticated using(bucket_id='novashare-avatars');
drop policy if exists ns_avatar_insert on storage.objects;
create policy ns_avatar_insert on storage.objects for insert to authenticated with check(bucket_id='novashare-avatars' and name=(select auth.uid())::text||'/avatar.jpg' and coalesce(auth.jwt()->>'is_anonymous','false')='false');
drop policy if exists ns_avatar_update on storage.objects;
create policy ns_avatar_update on storage.objects for update to authenticated using(bucket_id='novashare-avatars' and name=(select auth.uid())::text||'/avatar.jpg') with check(bucket_id='novashare-avatars' and name=(select auth.uid())::text||'/avatar.jpg' and coalesce(auth.jwt()->>'is_anonymous','false')='false');
drop policy if exists ns_avatar_delete on storage.objects;
create policy ns_avatar_delete on storage.objects for delete to authenticated using(bucket_id='novashare-avatars' and name=(select auth.uid())::text||'/avatar.jpg');
drop policy if exists ns_avatar_insert_guard on storage.objects;
create policy ns_avatar_insert_guard on storage.objects as restrictive for insert to anon,authenticated with check(bucket_id<>'novashare-avatars' or (name=(select auth.uid())::text||'/avatar.jpg' and coalesce(auth.jwt()->>'is_anonymous','false')='false'));
drop policy if exists ns_avatar_update_guard on storage.objects;
create policy ns_avatar_update_guard on storage.objects as restrictive for update to anon,authenticated using(bucket_id<>'novashare-avatars' or name=(select auth.uid())::text||'/avatar.jpg') with check(bucket_id<>'novashare-avatars' or (name=(select auth.uid())::text||'/avatar.jpg' and coalesce(auth.jwt()->>'is_anonymous','false')='false'));
drop policy if exists ns_avatar_delete_guard on storage.objects;
create policy ns_avatar_delete_guard on storage.objects as restrictive for delete to anon,authenticated using(bucket_id<>'novashare-avatars' or name=(select auth.uid())::text||'/avatar.jpg');
commit;
