-- Run after migrations 12 and 15. Does not change likes, saves or deletion rules.
begin;
create or replace function public.ns_can_comment(p_kind text,p_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select case p_kind
 when 'video' then exists(select 1 from public.videos v where v.id=p_id and not v.manual_hidden)
 when 'image' then exists(select 1 from public.image_posts p where p.id=p_id and p.status='published')
 when 'article' then exists(select 1 from public.article_posts p where p.id=p_id and p.status='published')
 else false end
$$;
revoke all on function public.ns_can_comment(text,uuid) from public,anon,authenticated;
grant execute on function public.ns_can_comment(text,uuid) to anon,authenticated;

-- video comments: only visible, published content; existing delete policies remain.
alter table public.video_comments enable row level security;
drop policy if exists ns_video_comment_read on public.video_comments;
drop policy if exists ns_video_comment_insert_guard on public.video_comments;
drop policy if exists ns_video_comment_read on public.video_comments;
drop policy if exists ns_video_comment_insert on public.video_comments;
create policy ns_video_comment_read on public.video_comments for select to anon,authenticated using (public.ns_can_comment('video',video_id) or (select public.novashare_is_admin()));
create policy ns_video_comment_insert on public.video_comments for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_comment('video',video_id));
drop policy if exists ns_all_comment_read_guard on public.video_comments;
create policy ns_all_comment_read_guard on public.video_comments as restrictive for select to anon,authenticated using (public.ns_can_comment('video',video_id) or (select public.novashare_is_admin()));
drop policy if exists ns_all_comment_insert_guard on public.video_comments;
create policy ns_all_comment_insert_guard on public.video_comments as restrictive for insert to anon,authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_comment('video',video_id));

-- image comments: only visible, published content; existing delete policies remain.
alter table public.image_comments enable row level security;
drop policy if exists ns_original_image_comment_read_guard on public.image_comments;
drop policy if exists ns_original_image_comment_insert_guard on public.image_comments;
drop policy if exists ns_image_comment_read on public.image_comments;
drop policy if exists ns_image_comment_insert on public.image_comments;
create policy ns_image_comment_read on public.image_comments for select to anon,authenticated using (public.ns_can_comment('image',image_id) or (select public.novashare_is_admin()));
create policy ns_image_comment_insert on public.image_comments for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_comment('image',image_id));
drop policy if exists ns_all_comment_read_guard on public.image_comments;
create policy ns_all_comment_read_guard on public.image_comments as restrictive for select to anon,authenticated using (public.ns_can_comment('image',image_id) or (select public.novashare_is_admin()));
drop policy if exists ns_all_comment_insert_guard on public.image_comments;
create policy ns_all_comment_insert_guard on public.image_comments as restrictive for insert to anon,authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_comment('image',image_id));

-- article comments: only visible, published content; existing delete policies remain.
alter table public.article_comments enable row level security;
drop policy if exists ns_original_article_comment_read_guard on public.article_comments;
drop policy if exists ns_original_article_comment_insert_guard on public.article_comments;
drop policy if exists ns_article_comment_read on public.article_comments;
drop policy if exists ns_article_comment_insert on public.article_comments;
create policy ns_article_comment_read on public.article_comments for select to anon,authenticated using (public.ns_can_comment('article',article_id) or (select public.novashare_is_admin()));
create policy ns_article_comment_insert on public.article_comments for insert to authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_comment('article',article_id));
drop policy if exists ns_all_comment_read_guard on public.article_comments;
create policy ns_all_comment_read_guard on public.article_comments as restrictive for select to anon,authenticated using (public.ns_can_comment('article',article_id) or (select public.novashare_is_admin()));
drop policy if exists ns_all_comment_insert_guard on public.article_comments;
create policy ns_all_comment_insert_guard on public.article_comments as restrictive for insert to anon,authenticated with check (user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and public.ns_can_comment('article',article_id));
commit;
