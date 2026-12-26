-- Requires 05-admin and 08-original-videos. Run as postgres in SQL Editor.
begin;
alter table public.videos add column if not exists original_owner_id uuid references auth.users(id) on delete set null;
create table if not exists public.ns_hosted_uploads (
 id uuid primary key default gen_random_uuid(), owner_id uuid references auth.users(id) on delete set null,
 title text not null check(length(trim(title)) between 1 and 300), description text not null check(length(description)<=3000),
 category text not null check(length(category) between 1 and 100), tags text[] not null default '{}',
 duration integer not null check(duration between 1 and 7200),
 status text not null default 'draft' check(status in ('draft','review','published','deleting','deleted')),
 created_at timestamptz not null default now()
);
alter table public.ns_hosted_uploads enable row level security;
revoke all on public.ns_hosted_uploads from public,anon,authenticated;
grant select on public.ns_hosted_uploads to authenticated;
drop policy if exists ns_hosted_admin_read on public.ns_hosted_uploads;
create policy ns_hosted_admin_read on public.ns_hosted_uploads for select to authenticated using ((select public.novashare_is_admin()));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('novashare-video-files','novashare-video-files',false,50000000,array['video/mp4']),
 ('novashare-video-covers','novashare-video-covers',false,1000000,array['image/jpeg']) on conflict(id) do nothing;
do $$ begin if exists(select 1 from storage.buckets where id in ('novashare-video-files','novashare-video-covers') and (public or file_size_limit is distinct from case when id='novashare-video-files' then 50000000::bigint else 1000000::bigint end or allowed_mime_types is distinct from case when id='novashare-video-files' then array['video/mp4'] else array['image/jpeg'] end)) then raise exception 'Hosted video bucket configuration mismatch';end if;end $$;
create or replace function public.ns_hosted_access(b text,n text,op text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ns_hosted_uploads u where n=u.id::text || case when b='novashare-video-files' then '/video.mp4' else '/cover.jpg' end and b in ('novashare-video-files','novashare-video-covers') and (
 (op='read' and ((u.status<>'deleted' and public.novashare_is_admin()) or (u.status='published' and exists(select 1 from public.videos v where v.id=u.id and not v.manual_hidden)))) or
 (op='insert' and u.status='draft' and u.owner_id=auth.uid() and public.novashare_is_admin()) or
 (op='delete' and u.status='deleting' and public.novashare_is_admin())))
$$;
revoke all on function public.ns_hosted_access(text,text,text) from public,anon,authenticated;
grant execute on function public.ns_hosted_access(text,text,text) to anon,authenticated;
drop policy if exists ns_hv_read on storage.objects;
create policy ns_hv_read on storage.objects for select to anon,authenticated using (public.ns_hosted_access(bucket_id,name,'read'));
drop policy if exists ns_hv_read_guard on storage.objects;
create policy ns_hv_read_guard on storage.objects as restrictive for select to anon,authenticated using (bucket_id not in ('novashare-video-files','novashare-video-covers') or public.ns_hosted_access(bucket_id,name,'read'));
drop policy if exists ns_hv_insert on storage.objects;
create policy ns_hv_insert on storage.objects for insert to authenticated with check (public.ns_hosted_access(bucket_id,name,'insert'));
drop policy if exists ns_hv_insert_guard on storage.objects;
create policy ns_hv_insert_guard on storage.objects as restrictive for insert to anon,authenticated with check (bucket_id not in ('novashare-video-files','novashare-video-covers') or public.ns_hosted_access(bucket_id,name,'insert'));
drop policy if exists ns_hv_update_guard on storage.objects;
create policy ns_hv_update_guard on storage.objects as restrictive for update to anon,authenticated using (bucket_id not in ('novashare-video-files','novashare-video-covers')) with check (bucket_id not in ('novashare-video-files','novashare-video-covers'));
drop policy if exists ns_hv_delete on storage.objects;
create policy ns_hv_delete on storage.objects for delete to authenticated using (public.ns_hosted_access(bucket_id,name,'delete'));
drop policy if exists ns_hv_delete_guard on storage.objects;
create policy ns_hv_delete_guard on storage.objects as restrictive for delete to anon,authenticated using (bucket_id not in ('novashare-video-files','novashare-video-covers') or public.ns_hosted_access(bucket_id,name,'delete'));
create or replace function public.ns_hosted_reserve(p_title text,p_description text,p_category text,p_tags text[],p_duration integer) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501';end if;
 perform pg_catalog.pg_advisory_xact_lock(91823201);
 if (select count(*) from public.ns_hosted_uploads where status<>'deleted')>=9 then raise exception 'Video storage slots full (9)';end if;
 if (select count(*) from public.ns_hosted_uploads where owner_id=auth.uid() and created_at>now()-interval '24 hours')>=2 then raise exception 'Daily upload limit reached';end if;
 if coalesce(cardinality(p_tags),0)>12 or length(coalesce(array_to_string(p_tags,','),''))>600 then raise exception 'Invalid tags';end if;
 insert into public.ns_hosted_uploads(owner_id,title,description,category,tags,duration) values(auth.uid(),trim(p_title),coalesce(p_description,''),trim(p_category),coalesce(p_tags,'{}'),p_duration) returning id into result;return result;
end;$$;
create or replace function public.ns_hosted_action(p_id uuid,p_action text) returns boolean language plpgsql security definer set search_path='' as $$
declare u public.ns_hosted_uploads%rowtype; nickname text;begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501';end if;
 select * into u from public.ns_hosted_uploads where id=p_id for update;
 if not found then raise exception 'Upload not found';end if;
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
-- Prevent ordinary video record deletion or restoration while files are being removed.
create or replace function public.ns_hosted_video_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.src like 'novashare-upload:%' then
  if tg_op='DELETE' then
   if not exists(select 1 from public.ns_hosted_uploads where id=old.id and status='deleting') or exists(select 1 from storage.objects where (bucket_id='novashare-video-files' and name=old.id::text||'/video.mp4') or (bucket_id='novashare-video-covers' and name=old.id::text||'/cover.jpg')) then raise exception 'Use hosted video deletion page';end if;
  elsif new.src is distinct from old.src or (not new.manual_hidden and not exists(select 1 from public.ns_hosted_uploads where id=old.id and status='published')) then raise exception 'Invalid hosted video change';end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end;$$;
drop trigger if exists ns_hosted_video_guard on public.videos;
create trigger ns_hosted_video_guard before update or delete on public.videos for each row execute function public.ns_hosted_video_guard();
revoke all on function public.ns_hosted_reserve(text,text,text,text[],integer),public.ns_hosted_action(uuid,text),public.ns_hosted_video_guard() from public,anon,authenticated;
grant execute on function public.ns_hosted_reserve(text,text,text,text[],integer),public.ns_hosted_action(uuid,text) to authenticated;
-- Disable new legacy link submissions; existing records remain unchanged.
do $$ begin if to_regprocedure('public.novashare_submit_original_video(text,text,text)') is not null then execute 'revoke execute on function public.novashare_submit_original_video(text,text,text) from authenticated'; end if; end $$;
commit;
