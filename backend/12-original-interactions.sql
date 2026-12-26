-- Requires successful migrations 05–10. This migration preserves all existing rows.
begin;
-- Fail before changing anything if a prerequisite is missing.
do $$
declare t text;
begin
 foreach t in array array['videos','image_posts','article_posts','image_comments','article_comments','content_reactions','creator_follows','ns_hosted_uploads','original_video_submissions'] loop
  if to_regclass('public.'||t) is null then raise exception 'Missing prerequisite table: public.% (complete earlier migrations first)',t; end if;
 end loop;
end $$;
-- The existing article public-read policy invokes this boolean predicate as anon.
-- The predicate checks auth.uid() against the private admin table; anonymous callers return false.
grant execute on function public.novashare_is_admin() to anon;
-- Security invoker intentionally respects the caller's existing content visibility policies.
create or replace function public.ns_can_interact_original(p_kind text,p_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select case p_kind
 when 'video' then exists(select 1 from public.videos v where v.id=p_id and v.original_owner_id is not null and not v.manual_hidden)
 when 'image' then exists(select 1 from public.image_posts p where p.id=p_id and p.mode='original' and p.status='published')
 when 'article' then exists(select 1 from public.article_posts p where p.id=p_id and p.mode='original' and p.status='published')
 else false end
$$;
revoke all on function public.ns_can_interact_original(text,uuid) from public,anon,authenticated;
grant execute on function public.ns_can_interact_original(text,uuid) to anon,authenticated;
alter table public.content_reactions enable row level security;
drop policy if exists ns_original_reaction_insert_guard on public.content_reactions;
create policy ns_original_reaction_insert_guard on public.content_reactions as restrictive for insert to anon,authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_interact_original(kind,content_id));
-- No update path; old likes/saves remain stored privately, but are filtered from the UI.
revoke update on public.content_reactions from public,anon,authenticated;
-- Existing comments remain available to administrators for moderation, not to ordinary viewers of external posts.
alter table public.image_comments enable row level security;
drop policy if exists ns_original_image_comment_read_guard on public.image_comments;
create policy ns_original_image_comment_read_guard on public.image_comments as restrictive for select to anon,authenticated using (public.ns_can_interact_original('image',image_id) or (select public.novashare_is_admin()));
drop policy if exists ns_original_image_comment_insert_guard on public.image_comments;
create policy ns_original_image_comment_insert_guard on public.image_comments as restrictive for insert to anon,authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_interact_original('image',image_id));
revoke update on public.image_comments from public,anon,authenticated;
alter table public.article_comments enable row level security;
drop policy if exists ns_original_article_comment_read_guard on public.article_comments;
create policy ns_original_article_comment_read_guard on public.article_comments as restrictive for select to anon,authenticated using (public.ns_can_interact_original('article',article_id) or (select public.novashare_is_admin()));
drop policy if exists ns_original_article_comment_insert_guard on public.article_comments;
create policy ns_original_article_comment_insert_guard on public.article_comments as restrictive for insert to anon,authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_interact_original('article',article_id));
revoke update on public.article_comments from public,anon,authenticated;
-- Video detail pages previously did not offer video comments.
create table if not exists public.video_comments (
 id uuid primary key default gen_random_uuid(),
 video_id uuid not null references public.videos(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 body text not null check(char_length(trim(body)) between 1 and 2000),
 created_at timestamptz not null default now()
);
create index if not exists ns_video_comment_order on public.video_comments(video_id,created_at,id);
alter table public.video_comments enable row level security;
revoke all on public.video_comments from public,anon,authenticated;
grant select on public.video_comments to anon,authenticated;
grant insert(video_id,user_id,body),delete on public.video_comments to authenticated;
drop policy if exists ns_video_comment_read on public.video_comments;
create policy ns_video_comment_read on public.video_comments for select to anon,authenticated using (public.ns_can_interact_original('video',video_id) or (select public.novashare_is_admin()));
drop policy if exists ns_video_comment_insert on public.video_comments;
create policy ns_video_comment_insert on public.video_comments for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_interact_original('video',video_id));
drop policy if exists ns_video_comment_delete on public.video_comments;
create policy ns_video_comment_delete on public.video_comments for delete to authenticated using (user_id=(select auth.uid()) or (select public.novashare_is_admin()));
drop policy if exists ns_video_comment_insert_guard on public.video_comments;
create policy ns_video_comment_insert_guard on public.video_comments as restrictive for insert to anon,authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_interact_original('video',video_id));
commit;
