-- Run after 05,08,09,13,15,18. Run once in SQL Editor as postgres.
begin;
alter table public.videos add column if not exists shared_by uuid references auth.users(id) on delete set null;
create index if not exists ns_videos_shared_by_idx on public.videos(shared_by);
create or replace function public.ns_video_member() returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' and exists(select 1 from auth.users u where u.id=auth.uid() and u.email_confirmed_at is not null)
$$;
revoke all on function public.ns_video_member() from public,anon,authenticated;
grant execute on function public.ns_video_member() to authenticated;
create table if not exists public.ns_video_rate_events (uid uuid not null, kind text not null, created_at timestamptz not null default now());
alter table public.ns_video_rate_events enable row level security;
revoke all on public.ns_video_rate_events from public,anon,authenticated;
create index if not exists ns_video_rate_time_idx on public.ns_video_rate_events(created_at);
create or replace function public.ns_video_consume(p_kind text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not public.ns_video_member() then raise exception 'Verified login required' using errcode='42501';end if;
 if p_kind not in ('lookup','share') or p_kind is null then raise exception 'Invalid operation';end if;
 perform pg_catalog.pg_advisory_xact_lock(91823219);
 delete from public.ns_video_rate_events where created_at<now()-interval '24 hours';
 if (select count(*) from public.ns_video_rate_events where uid=auth.uid() and kind=p_kind)>= (case when p_kind='lookup' then 20 else 5 end) then raise exception 'Daily video limit reached';end if;
 if (select count(*) from public.ns_video_rate_events where kind=p_kind)>= (case when p_kind='lookup' then 500 else 100 end) then raise exception 'Site daily video limit reached';end if;
 insert into public.ns_video_rate_events(uid,kind) values(auth.uid(),p_kind);return true;
end;$$;
revoke all on function public.ns_video_consume(text) from public,anon,authenticated;
grant execute on function public.ns_video_consume(text) to authenticated;
create or replace function public.ns_share_external_video(p_data jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare vsrc text:=p_data->>'src'; platform text:=p_data->>'source'; title text:=trim(coalesce(p_data->>'title','')); author text:=coalesce(p_data->>'author',''); thumb text:=coalesce(p_data->>'thumb',''); note text:=coalesce(p_data->>'desc',''); cat text:=coalesce(p_data->>'category','其他'); tags text[]; result uuid;
begin
 if not public.ns_video_member() then raise exception 'Verified login required' using errcode='42501';end if;
 if not coalesce((platform='Bilibili' and vsrc ~ '^https://www[.]bilibili[.]com/video/BV[0-9A-Za-z]{10}/$') or (platform='YouTube' and vsrc ~ '^https://www[.]youtube[.]com/watch[?]v=[0-9A-Za-z_-]{11}$') or (platform='Niconico' and vsrc ~ '^https://www[.]nicovideo[.]jp/watch/(sm|so|nm)[0-9]{1,20}$') or (platform='抖音' and vsrc ~ '^https://www[.]douyin[.]com/video/[0-9]{10,25}$'),false) then raise exception 'Invalid platform URL';end if;
 if length(title) not between 1 and 500 or length(author)>300 or length(note)>5000 or length(cat) not between 1 and 100 or length(thumb)>2000 or (thumb<>'' and thumb !~ '^https://[^[:space:]]+$') then raise exception 'Invalid metadata';end if;
 if jsonb_typeof(p_data->'tags') is distinct from 'array' or jsonb_array_length(p_data->'tags')>30 then raise exception 'Invalid tags';end if;
 select array(select jsonb_array_elements_text(p_data->'tags')) into tags;
 if exists(select 1 from unnest(tags) t where length(t)>80) then raise exception 'Invalid tags';end if;
 perform public.ns_video_consume('share');
 -- Canonical URL and existing unique src constraint protect against duplicate submissions.
 insert into public.videos(kind,title,author,"desc",thumb,src,category,tags,duration,year,views,source,shared_by,original_owner_id,manual_hidden,api_available,api_refreshed_at)
 values('video',title,author,note,thumb,vsrc,cat,tags,greatest(0,least(864000,coalesce((p_data->>'duration')::integer,0))),nullif(p_data->>'year','')::integer,greatest(0,coalesce((p_data->>'views')::integer,0)),platform,auth.uid(),null,false,true,case when platform='YouTube' then now() else null end) returning id into result;
 return result;
end;$$;
revoke all on function public.ns_share_external_video(jsonb) from public,anon,authenticated;
grant execute on function public.ns_share_external_video(jsonb) to authenticated;
-- Preserve administrator-only direct inserts, updates and deletes.
create or replace function public.ns_hosted_access(b text,n text,op text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ns_hosted_uploads u where n=u.id::text || case when b='novashare-video-files' then '/video.mp4' else '/cover.jpg' end and b in ('novashare-video-files','novashare-video-covers') and (
 (op='read' and ((u.status<>'deleted' and public.novashare_is_admin()) or (u.status in ('draft','review','deleting') and u.owner_id=auth.uid() and coalesce(auth.jwt()->>'is_anonymous','false')='false') or (u.status='published' and exists(select 1 from public.videos v where v.id=u.id and not v.manual_hidden)))) or
 (op='insert' and u.status='draft' and u.owner_id=auth.uid() and public.ns_video_member()) or
 (op='delete' and u.status='deleting' and (public.novashare_is_admin() or (u.owner_id=auth.uid() and coalesce(auth.jwt()->>'is_anonymous','false')='false')))))
$$;
create or replace function public.ns_hosted_reserve(p_title text,p_description text,p_category text,p_tags text[],p_duration integer) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;begin
 if not public.ns_video_member() then raise exception 'Verified login required' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(91823201);
 if (select count(*) from public.ns_hosted_uploads where status<>'deleted')>=9 then raise exception 'Video storage slots full (9)';end if;
 if (select count(*) from public.ns_hosted_uploads where owner_id=auth.uid() and created_at>now()-interval '24 hours')>=2 then raise exception 'Daily upload limit reached';end if;
 if coalesce(cardinality(p_tags),0)>12 or length(coalesce(array_to_string(p_tags,','),''))>600 then raise exception 'Invalid tags';end if;
 insert into public.ns_hosted_uploads(owner_id,title,description,category,tags,duration) values(auth.uid(),trim(p_title),coalesce(p_description,''),trim(p_category),coalesce(p_tags,'{}'),p_duration) returning id into result;return result;
end;$$;
create or replace function public.ns_hosted_action(p_id uuid,p_action text) returns boolean language plpgsql security definer set search_path='' as $$
declare u public.ns_hosted_uploads%rowtype; nickname text;begin
 if not public.ns_video_member() then raise exception 'Verified login required' using errcode='42501';end if;
 select * into u from public.ns_hosted_uploads where id=p_id for update;
 if not found then raise exception 'Upload not found';end if;
 if not public.novashare_is_admin() and (p_action is distinct from 'submit' or u.owner_id is distinct from auth.uid()) then raise exception 'Forbidden' using errcode='42501';end if;
 if p_action in ('submit','publish') then
  if not exists(select 1 from storage.objects where bucket_id='novashare-video-files' and name=p_id::text||'/video.mp4') then raise exception 'Video file missing';end if;
  if p_action='submit' and u.status='draft' then update public.ns_hosted_uploads set status='review' where id=p_id;
  elsif p_action='publish' and u.status='review' then
   select p.nickname into nickname from public.profiles p where p.id=u.owner_id;
   insert into public.videos(id,kind,title,author,"desc",thumb,src,category,tags,duration,year,views,source,original_owner_id,manual_hidden) values(p_id,'video',u.title,coalesce(nickname,'原创作者'),u.description,'','novashare-upload:'||p_id::text,u.category,u.tags,u.duration,extract(year from now())::integer,0,'NOVASHARE',u.owner_id,false);
   update public.ns_hosted_uploads set status='published' where id=p_id;
  else raise exception 'Invalid state';end if;
 elsif p_action='begin_delete' and u.status<>'deleted' then
  update public.videos set manual_hidden=true where id=p_id;
  update public.ns_hosted_uploads set status='deleting' where id=p_id;
 elsif p_action='finish_delete' and u.status='deleting' then
  if exists(select 1 from storage.objects where (bucket_id='novashare-video-files' and name=p_id::text||'/video.mp4') or (bucket_id='novashare-video-covers' and name=p_id::text||'/cover.jpg')) then raise exception 'Remove storage files first';end if;
  delete from public.videos where id=p_id;
  update public.ns_hosted_uploads set status='deleted' where id=p_id;
 else raise exception 'Invalid action or state';end if;return true;
end;$$;
create or replace function public.ns_list_own_works() returns table(id uuid, kind text, title text, status text, mode text, created_at timestamptz) language sql stable security definer set search_path='' as $$
 select x.id,x.kind,x.title,x.status,x.mode,x.created_at from (
  select u.id,'hosted'::text as kind,u.title,case when u.status='published' and exists(select 1 from public.videos v where v.id=u.id and v.manual_hidden) then 'hidden' else u.status end as status,'original'::text as mode,u.created_at from public.ns_hosted_uploads u where u.owner_id=auth.uid() and u.status<>'deleted'
  union all select v.id,'video',v.title,case when v.manual_hidden then 'hidden' else 'published' end,'original',v.created_at from public.videos v where v.original_owner_id=auth.uid() and v.src not like 'novashare-upload:%'
  union all select v.id,'video',v.title,case when v.manual_hidden then 'hidden' else 'published' end,'external',v.created_at from public.videos v where v.shared_by=auth.uid() and v.original_owner_id is null
  union all select s.id,'submission',s.title,s.status,'original',s.created_at from public.original_video_submissions s where s.user_id=auth.uid() and s.video_id is null
  union all select p.id,'image',p.title,case when exists(select 1 from public.ns_image_removals r where r.id=p.id) then 'deleting' else p.status end,p.mode,p.created_at from public.image_posts p where p.user_id=auth.uid()
  union all select a.id,'article',a.title,a.status,a.mode,a.created_at from public.article_posts a where a.user_id=auth.uid()
 ) x where auth.uid() is not null and coalesce(auth.jwt()->>'is_anonymous','false')='false' order by x.created_at desc,x.id
$$;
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
  select * into v from public.videos where id=p_id and (original_owner_id=uid or (original_owner_id is null and shared_by=uid)) for update;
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
commit;
