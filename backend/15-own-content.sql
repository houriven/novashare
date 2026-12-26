-- Run after 05, 06, 07, 08, 09, 10, 11, 12 and 14. Transactional migration.
begin;
-- Keep a durable deletion marker until Storage API has removed the bytes.
create table if not exists public.ns_image_removals (id uuid primary key references public.image_posts(id) on delete cascade, owner_id uuid not null, path text not null);
alter table public.ns_image_removals enable row level security;
revoke all on public.ns_image_removals from public,anon,authenticated;
create or replace function public.ns_owner_image_removal(n text) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and exists(select 1 from public.ns_image_removals r where r.owner_id=auth.uid() and r.path=n)
$$;
revoke all on function public.ns_owner_image_removal(text) from public,anon,authenticated;
grant execute on function public.ns_owner_image_removal(text) to anon,authenticated;
create or replace function public.ns_image_removal_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status<>'hidden' and exists(select 1 from public.ns_image_removals where id=old.id) then raise exception 'Image deletion in progress'; end if;
 return new;
end;$$;
drop trigger if exists ns_image_removal_guard on public.image_posts;
create trigger ns_image_removal_guard before update on public.image_posts for each row execute function public.ns_image_removal_guard();
revoke all on function public.ns_image_removal_guard() from public,anon,authenticated;
drop policy if exists ns_image_owner_storage_delete on storage.objects;
create policy ns_image_owner_storage_delete on storage.objects for delete to authenticated using(bucket_id='novashare-images' and public.ns_owner_image_removal(name));
drop policy if exists ns_image_storage_delete_guard on storage.objects;
create policy ns_image_storage_delete_guard on storage.objects as restrictive for delete to anon,authenticated using(bucket_id<>'novashare-images' or public.ns_image_is_admin() or public.ns_owner_image_removal(name));
-- Hosted video pending submissions are visible only to their owner or an administrator.
drop policy if exists ns_hosted_owner_read on public.ns_hosted_uploads;
create policy ns_hosted_owner_read on public.ns_hosted_uploads for select to authenticated using(owner_id=auth.uid() and coalesce(auth.jwt()->>'is_anonymous','false')='false');
create or replace function public.ns_hosted_access(b text,n text,op text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ns_hosted_uploads u where n=u.id::text || case when b='novashare-video-files' then '/video.mp4' else '/cover.jpg' end and b in ('novashare-video-files','novashare-video-covers') and (
 (op='read' and ((u.status<>'deleted' and public.novashare_is_admin()) or (u.status='deleting' and u.owner_id=auth.uid() and coalesce(auth.jwt()->>'is_anonymous','false')='false') or (u.status='published' and exists(select 1 from public.videos v where v.id=u.id and not v.manual_hidden)))) or
 (op='insert' and u.status='draft' and u.owner_id=auth.uid() and public.novashare_is_admin()) or
 (op='delete' and u.status='deleting' and (public.novashare_is_admin() or (u.owner_id=auth.uid() and coalesce(auth.jwt()->>'is_anonymous','false')='false')))))
$$;
-- Owner-only RPC; never accept a client supplied storage path or owner ID.
create or replace function public.ns_remove_own_work(p_kind text,p_id uuid,p_step text) returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); img public.image_posts%rowtype; u public.ns_hosted_uploads%rowtype; v public.videos%rowtype; s public.original_video_submissions%rowtype;
begin
 if uid is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Login required' using errcode='42501';end if;
 if p_step not in ('begin','finish') or p_step is null then raise exception 'Invalid step';end if;
 if p_kind='image' then
  select * into img from public.image_posts where id=p_id and user_id=uid for update;
  if not found then raise exception 'Work not found or not owned' using errcode='42501';end if;
  if img.storage_path is null then delete from public.image_posts where id=p_id;return jsonb_build_object('done',true);end if;
  if img.storage_path<>uid::text||'/'||p_id::text||'/image' then raise exception 'Unexpected file path; contact developer';end if;
  if p_step='begin' then
   insert into public.ns_image_removals values(p_id,uid,img.storage_path) on conflict(id) do nothing;
   update public.image_posts set status='hidden' where id=p_id;
   return jsonb_build_object('done',false,'files',jsonb_build_array(jsonb_build_object('bucket','novashare-images','path',img.storage_path)));
  end if;
  if not exists(select 1 from public.ns_image_removals where id=p_id and owner_id=uid) or exists(select 1 from storage.objects where bucket_id='novashare-images' and name=img.storage_path) then raise exception 'Remove storage files first';end if;
  delete from public.image_posts where id=p_id;
 elsif p_kind='hosted' then
  select * into u from public.ns_hosted_uploads where id=p_id and owner_id=uid for update;
  if not found then raise exception 'Work not found or not owned' using errcode='42501';end if;
  if u.status='deleted' then return jsonb_build_object('done',true);end if;
  if p_step='begin' then
   update public.videos set manual_hidden=true where id=p_id and original_owner_id=uid;
   update public.ns_hosted_uploads set status='deleting' where id=p_id;
   return jsonb_build_object('done',false,'files',jsonb_build_array(jsonb_build_object('bucket','novashare-video-files','path',p_id::text||'/video.mp4'),jsonb_build_object('bucket','novashare-video-covers','path',p_id::text||'/cover.jpg')));
  end if;
  if u.status<>'deleting' or exists(select 1 from storage.objects where (bucket_id='novashare-video-files' and name=p_id::text||'/video.mp4') or (bucket_id='novashare-video-covers' and name=p_id::text||'/cover.jpg')) then raise exception 'Remove storage files first';end if;
  delete from public.videos where id=p_id and original_owner_id=uid;
  update public.ns_hosted_uploads set status='deleted' where id=p_id;
 elsif p_kind='article' then
  delete from public.article_posts where id=p_id and user_id=uid;
  if not found then raise exception 'Work not found or not owned' using errcode='42501';end if;
 elsif p_kind='video' then
  select * into v from public.videos where id=p_id and original_owner_id=uid for update;
  if not found or v.src like 'novashare-upload:%' then raise exception 'Work not found or use hosted deletion' using errcode='42501';end if;
  delete from public.original_video_submissions where video_id=p_id and user_id=uid;
  delete from public.videos where id=p_id;
 elsif p_kind='submission' then
  select * into s from public.original_video_submissions where id=p_id and user_id=uid for update;
  if not found then raise exception 'Work not found or not owned' using errcode='42501';end if;
  if s.video_id is not null then raise exception 'Delete the linked published video instead';end if;
  delete from public.original_video_submissions where id=p_id;
 else raise exception 'Invalid work type';end if;
 return jsonb_build_object('done',true);
end;$$;
revoke all on function public.ns_remove_own_work(text,uuid,text) from public,anon,authenticated;
grant execute on function public.ns_remove_own_work(text,uuid,text) to authenticated;
-- Private owner list includes unpublished rows without broadening public video visibility.
create or replace function public.ns_list_own_works() returns table(id uuid, kind text, title text, status text, mode text, created_at timestamptz) language sql stable security definer set search_path='' as $$
 select x.id,x.kind,x.title,x.status,x.mode,x.created_at from (
  select u.id,'hosted'::text as kind,u.title,case when u.status='published' and exists(select 1 from public.videos v where v.id=u.id and v.manual_hidden) then 'hidden' else u.status end as status,'original'::text as mode,u.created_at from public.ns_hosted_uploads u where u.owner_id=auth.uid() and u.status<>'deleted'
  union all select v.id,'video',v.title,case when v.manual_hidden then 'hidden' else 'published' end,'original',v.created_at from public.videos v where v.original_owner_id=auth.uid() and v.src not like 'novashare-upload:%'
  union all select s.id,'submission',s.title,s.status,'original',s.created_at from public.original_video_submissions s where s.user_id=auth.uid() and s.video_id is null
  union all select p.id,'image',p.title,case when exists(select 1 from public.ns_image_removals r where r.id=p.id) then 'deleting' else p.status end,p.mode,p.created_at from public.image_posts p where p.user_id=auth.uid()
  union all select a.id,'article',a.title,a.status,a.mode,a.created_at from public.article_posts a where a.user_id=auth.uid()
 ) x where auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' order by x.created_at desc,x.id
$$;
revoke all on function public.ns_list_own_works() from public,anon,authenticated;
grant execute on function public.ns_list_own_works() to authenticated;
-- Clean polymorphic reactions; comments and watch history use existing FK cascades.
create or replace function public.ns_cleanup_work_reactions() returns trigger language plpgsql security definer set search_path='' as $$
begin delete from public.content_reactions where kind=tg_argv[0] and content_id=old.id;return old;end;$$;
revoke all on function public.ns_cleanup_work_reactions() from public,anon,authenticated;
drop trigger if exists ns_cleanup_work_reactions on public.videos;
create trigger ns_cleanup_work_reactions after delete on public.videos for each row execute function public.ns_cleanup_work_reactions('video');
drop trigger if exists ns_cleanup_work_reactions on public.image_posts;
create trigger ns_cleanup_work_reactions after delete on public.image_posts for each row execute function public.ns_cleanup_work_reactions('image');
drop trigger if exists ns_cleanup_work_reactions on public.article_posts;
create trigger ns_cleanup_work_reactions after delete on public.article_posts for each row execute function public.ns_cleanup_work_reactions('article');
grant delete on public.video_comments to authenticated;
drop policy if exists ns_manage_comment_delete on public.video_comments;
create policy ns_manage_comment_delete on public.video_comments for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin() or exists(select 1 from public.videos p where p.id=video_comments.video_id and p.original_owner_id=auth.uid() and true)));
drop policy if exists ns_manage_comment_delete_guard on public.video_comments;
create policy ns_manage_comment_delete_guard on public.video_comments as restrictive for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin() or exists(select 1 from public.videos p where p.id=video_comments.video_id and p.original_owner_id=auth.uid() and true)));
grant delete on public.image_comments to authenticated;
drop policy if exists ns_manage_comment_delete on public.image_comments;
create policy ns_manage_comment_delete on public.image_comments for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin() or exists(select 1 from public.image_posts p where p.id=image_comments.image_id and p.user_id=auth.uid() and p.mode='original')));
drop policy if exists ns_manage_comment_delete_guard on public.image_comments;
create policy ns_manage_comment_delete_guard on public.image_comments as restrictive for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin() or exists(select 1 from public.image_posts p where p.id=image_comments.image_id and p.user_id=auth.uid() and p.mode='original')));
grant delete on public.article_comments to authenticated;
drop policy if exists ns_manage_comment_delete on public.article_comments;
create policy ns_manage_comment_delete on public.article_comments for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin() or exists(select 1 from public.article_posts p where p.id=article_comments.article_id and p.user_id=auth.uid() and p.mode='original')));
drop policy if exists ns_manage_comment_delete_guard on public.article_comments;
create policy ns_manage_comment_delete_guard on public.article_comments as restrictive for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin() or exists(select 1 from public.article_posts p where p.id=article_comments.article_id and p.user_id=auth.uid() and p.mode='original')));
grant delete on public.replies to authenticated;
drop policy if exists ns_manage_comment_delete on public.replies;
create policy ns_manage_comment_delete on public.replies for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin()));
drop policy if exists ns_manage_comment_delete_guard on public.replies;
create policy ns_manage_comment_delete_guard on public.replies as restrictive for delete to authenticated using (auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and (user_id=auth.uid() or public.novashare_is_admin()));
-- Anonymous accounts cannot delete comments even if another legacy policy is permissive.
drop policy if exists ns_manage_comment_anon_guard on public.video_comments;
create policy ns_manage_comment_anon_guard on public.video_comments as restrictive for delete to anon using(false);
drop policy if exists ns_manage_comment_anon_guard on public.image_comments;
create policy ns_manage_comment_anon_guard on public.image_comments as restrictive for delete to anon using(false);
drop policy if exists ns_manage_comment_anon_guard on public.article_comments;
create policy ns_manage_comment_anon_guard on public.article_comments as restrictive for delete to anon using(false);
drop policy if exists ns_manage_comment_anon_guard on public.replies;
create policy ns_manage_comment_anon_guard on public.replies as restrictive for delete to anon using(false);
commit;
