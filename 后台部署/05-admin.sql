-- Run in SQL Editor. Replace the UUID placeholder with YOUR existing auth user ID.
-- All changes are transactional; no existing video is deleted.
begin;
create table if not exists public.novashare_admins (
 user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.novashare_admins enable row level security;
revoke all on public.novashare_admins from public, anon, authenticated;
insert into public.novashare_admins(user_id) values ('REPLACE_WITH_YOUR_USER_UUID'::uuid) on conflict do nothing;
alter table public.videos add column if not exists manual_hidden boolean not null default false;
alter table public.videos enable row level security;
drop policy if exists novashare_manual_visibility on public.videos;
create policy novashare_manual_visibility on public.videos as restrictive for select to anon, authenticated using (not manual_hidden);

create or replace function public.novashare_is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((auth.jwt()->>'is_anonymous')::boolean,false)=false
 and exists(select 1 from public.novashare_admins a where a.user_id=auth.uid());
$$;
-- Prevent ordinary browser users from editing or deleting videos even if an older permissive policy exists.
drop policy if exists novashare_admin_update_guard on public.videos;
create policy novashare_admin_update_guard on public.videos as restrictive for update to authenticated using (public.novashare_is_admin()) with check (public.novashare_is_admin());
drop policy if exists novashare_admin_delete_guard on public.videos;
create policy novashare_admin_delete_guard on public.videos as restrictive for delete to authenticated using (public.novashare_is_admin());
revoke update, delete on public.videos from anon;
create or replace function public.novashare_admin_videos(p_query text default '', p_filter text default 'all', p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(v)) from (
 select id,title,author,source,src,category,"desc",tags,manual_hidden,api_available,api_refreshed_at,created_at
 from public.videos
 where (p_filter='all' or (p_filter='hidden' and manual_hidden) or (p_filter='visible' and not manual_hidden))
 and (coalesce(p_query,'')='' or strpos(lower(coalesce(title,'')),lower(p_query))>0 or strpos(lower(coalesce(author,'')),lower(p_query))>0 or strpos(lower(coalesce(src,'')),lower(p_query))>0)
 order by created_at desc,id limit 50 offset greatest(coalesce(p_offset,0),0)
 ) v),'[]'::jsonb);
end; $$;
create or replace function public.novashare_admin_video_action(p_id uuid,p_action text,p_data jsonb default '{}'::jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
 if p_action='hide' then update public.videos set manual_hidden=true where id=p_id;
 elsif p_action='restore' then update public.videos set manual_hidden=false where id=p_id;
 elsif p_action='delete' then delete from public.videos where id=p_id;
 elsif p_action='edit' then
  if jsonb_typeof(p_data->'tags') is distinct from 'array' or length(coalesce(p_data->>'category','')) not between 1 and 100 or length(coalesce(p_data->>'desc',''))>5000 or jsonb_array_length(p_data->'tags')>30 then raise exception 'Invalid metadata'; end if;
  if exists(select 1 from jsonb_array_elements_text(p_data->'tags') t(value) where length(t.value)>80) then raise exception 'Tag too long'; end if;
  if length(trim(coalesce(p_data->>'title',''))) not between 1 and 500 or length(coalesce(p_data->>'author',''))>300 then raise exception 'Invalid title or author'; end if;
  update public.videos set category=trim(p_data->>'category'),"desc"=coalesce(p_data->>'desc',''),tags=array(select jsonb_array_elements_text(p_data->'tags')),
  title=case when lower(coalesce(source,''))='youtube' then title else trim(p_data->>'title') end,
  author=case when lower(coalesce(source,''))='youtube' then author else trim(coalesce(p_data->>'author','')) end where id=p_id;
 else raise exception 'Invalid action'; end if;
 get diagnostics n = row_count;
 return n=1;
end; $$;
create or replace function public.novashare_admin_requests(p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(r)) from (select id,user_id,kind,target,detail,created_at,status from public.site_requests order by created_at desc,id limit 50 offset greatest(coalesce(p_offset,0),0)) r),'[]'::jsonb);
end; $$;
create or replace function public.novashare_admin_request_status(p_id uuid,p_status text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
 if p_status is null or p_status not in ('pending','reviewing','closed') then raise exception 'Invalid status'; end if;
 update public.site_requests set status=p_status where id=p_id;
 get diagnostics n = row_count; return n=1;
end; $$;
revoke all on function public.novashare_is_admin(), public.novashare_admin_videos(text,text,integer), public.novashare_admin_video_action(uuid,text,jsonb), public.novashare_admin_requests(integer), public.novashare_admin_request_status(uuid,text) from public, anon, authenticated;
grant execute on function public.novashare_is_admin(), public.novashare_admin_videos(text,text,integer), public.novashare_admin_video_action(uuid,text,jsonb), public.novashare_admin_requests(integer), public.novashare_admin_request_status(uuid,text) to authenticated;
commit;
