-- Run once in Supabase SQL Editor, as postgres. Requires previous admin/community migrations.
begin;
alter table public.threads add column if not exists studio_hidden boolean not null default false;
alter table public.replies add column if not exists studio_hidden boolean not null default false;
-- Keep owner/legacy deletion separate from new admin moderation: never restore owner-deleted posts.
create or replace function public.yori_thread_visible(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.threads t where t.id=p_id and not t.management_hidden and not t.studio_hidden and public.yori_community_visible(t.community_id))
$$;
revoke all on function public.yori_thread_visible(uuid) from public;
grant execute on function public.yori_thread_visible(uuid) to anon,authenticated,service_role;
drop policy if exists yori_studio_thread_visible on public.threads;
create policy yori_studio_thread_visible on public.threads as restrictive for select to anon,authenticated using (not studio_hidden);
drop policy if exists yori_studio_thread_insert on public.threads;
create policy yori_studio_thread_insert on public.threads as restrictive for insert to authenticated with check (not studio_hidden);
drop policy if exists yori_studio_reply_insert on public.replies;
create policy yori_studio_reply_insert on public.replies as restrictive for insert to authenticated with check (not studio_hidden);
drop policy if exists yori_studio_reply_visible on public.replies;
create policy yori_studio_reply_visible on public.replies as restrictive for select to anon,authenticated using (not studio_hidden);
-- Prevent ordinary users from writing the new moderation flag through broad grants.
create or replace function public.yori_studio_reply_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if current_user in ('anon','authenticated') then
  if tg_op='INSERT' then
   if new.studio_hidden then raise exception 'Moderation flag cannot be changed directly' using errcode='42501'; end if;
  elsif tg_op='UPDATE' then
   if new.studio_hidden is distinct from old.studio_hidden then raise exception 'Moderation flag cannot be changed directly' using errcode='42501'; end if;
  end if;
 end if;
 return new;
end;$$;
revoke all on function public.yori_studio_reply_guard() from public,anon,authenticated;
drop trigger if exists yori_studio_reply_guard on public.replies;
create trigger yori_studio_reply_guard before insert or update on public.replies for each row execute function public.yori_studio_reply_guard();
drop trigger if exists yori_studio_thread_guard on public.threads;
create trigger yori_studio_thread_guard before insert or update on public.threads for each row execute function public.yori_studio_reply_guard();
create table if not exists public.yori_studio_log(
 id bigint generated always as identity primary key, actor uuid not null, kind text not null,
 target uuid not null, action text not null, reason text not null, created_at timestamptz not null default now()
);
alter table public.yori_studio_log enable row level security;
revoke all on public.yori_studio_log from public,anon,authenticated;
create or replace function public.yori_studio_queue(p_kind text default 'all', p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not coalesce(public.novashare_is_admin(),false) then raise exception 'Admin required' using errcode='42501'; end if;
 with items as (
  select 'image'::text kind,id,title,description as detail,status,created_at from public.image_posts where status='review'
  union all select 'article',id,title,description,status,created_at from public.article_posts where status='review'
  union all select 'hosted',id,title,description,status,created_at from public.ns_hosted_uploads where status='review'
  union all select 'original',id,title,note,status,created_at from public.original_video_submissions where status='pending'
  union all select 'request',id,kind::text,concat(coalesce(target,''),E'\n',coalesce(detail,'')),status::text,created_at from public.site_requests where status in ('pending','reviewing')
 ), counts as (select kind,count(*) n from items group by kind), page as (
  select kind,id,title,left(detail,800) detail,status,created_at from items where p_kind='all' or kind=p_kind or (p_kind='video' and kind in ('hosted','original'))
  order by created_at,id,kind limit 30 offset greatest(coalesce(p_offset,0),0)
 ) select jsonb_build_object('counts',coalesce((select jsonb_object_agg(kind,n) from counts),'{}'::jsonb),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by created_at,id,kind) from page),'[]'::jsonb)) into result;
 return result;
end;$$;
create or replace function public.yori_studio_original_focus(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(public.novashare_is_admin(),false) then raise exception 'Admin required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q)) from (select s.id,s.src,s.title,s.note,s.created_at,coalesce(p.nickname,'未知用户') nickname from public.original_video_submissions s left join public.profiles p on p.id=s.user_id where s.id=p_id and s.status='pending') q),'[]'::jsonb);
end;$$;
create or replace function public.yori_studio_request_focus(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not coalesce(public.novashare_is_admin(),false) then raise exception 'Admin required' using errcode='42501'; end if;
 return (select to_jsonb(r) from (select id,user_id,kind,target,detail,created_at,status from public.site_requests where id=p_id) r);
end;$$;
create or replace function public.yori_studio_list(p_kind text,p_query text default '',p_state text default 'all',p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; q text:=lower(left(coalesce(p_query,''),300)); off integer:=greatest(coalesce(p_offset,0),0);
begin
 if not coalesce(public.novashare_is_admin(),false) then raise exception 'Admin required' using errcode='42501'; end if;
 if p_kind='thread' then
  select coalesce(jsonb_agg(to_jsonb(x) order by created_at desc,id),'[]'::jsonb) into result from (
   select t.id,t.title,t.body,t.user_id,coalesce(p.nickname,'未知用户') nickname,c.name community_name,c.management_state community_state,t.management_hidden legacy_hidden,t.studio_hidden hidden,t.created_at
   from public.threads t left join public.profiles p on p.id=t.user_id left join public.communities c on c.id=t.community_id
   where (p_state='all' or (p_state='hidden' and (t.management_hidden or t.studio_hidden)) or (p_state='visible' and not t.management_hidden and not t.studio_hidden)) and (q='' or strpos(lower(concat_ws(' ',t.title,t.body,p.nickname,t.id::text)),q)>0)
   order by t.created_at desc,t.id limit 30 offset off) x;
 elsif p_kind='reply' then
  select coalesce(jsonb_agg(to_jsonb(x) order by created_at desc,id),'[]'::jsonb) into result from (
   select r.id,r.thread_id,r.body,r.user_id,coalesce(p.nickname,'未知用户') nickname,t.title,(t.management_hidden or t.studio_hidden) thread_hidden,c.management_state community_state,r.studio_hidden hidden,r.created_at
   from public.replies r left join public.profiles p on p.id=r.user_id left join public.threads t on t.id=r.thread_id left join public.communities c on c.id=t.community_id
   where (p_state='all' or (p_state='hidden' and r.studio_hidden) or (p_state='visible' and not r.studio_hidden)) and (q='' or strpos(lower(concat_ws(' ',r.body,t.title,p.nickname,r.id::text)),q)>0)
   order by r.created_at desc,r.id limit 30 offset off) x;
 elsif p_kind='user' then
  select coalesce(jsonb_agg(to_jsonb(x) order by nickname,id),'[]'::jsonb) into result from (
   select id,nickname,bio from public.profiles where q='' or strpos(lower(concat_ws(' ',nickname,id::text)),q)>0 order by nickname,id limit 30 offset off) x;
 elsif p_kind='log' then
  select coalesce(jsonb_agg(to_jsonb(x) order by created_at desc,id desc),'[]'::jsonb) into result from (
   select id,actor,kind,target,action,reason,created_at from public.yori_studio_log where q='' or strpos(lower(concat_ws(' ',actor::text,target::text,reason,kind,action)),q)>0 order by created_at desc,id desc limit 30 offset off) x;
 else raise exception 'Invalid kind'; end if;
 return result;
end;$$;
create or replace function public.yori_studio_discussion_action(p_kind text,p_id uuid,p_action text,p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare n integer; hide boolean;
begin
 if not coalesce(public.novashare_is_admin(),false) then raise exception 'Admin required' using errcode='42501'; end if;
 if p_action is null or p_action not in ('hide','restore') or p_kind is null or p_kind not in ('thread','reply') or length(trim(coalesce(p_reason,''))) not between 1 and 500 then raise exception 'Invalid moderation action'; end if;
 hide:=p_action='hide';
 if p_kind='thread' then update public.threads set studio_hidden=hide where id=p_id and not management_hidden and studio_hidden is distinct from hide;
 else update public.replies set studio_hidden=hide where id=p_id and studio_hidden is distinct from hide; end if;
 get diagnostics n=row_count;
 if n<>1 then return false; end if;
 insert into public.yori_studio_log(actor,kind,target,action,reason) values(auth.uid(),p_kind,p_id,p_action,trim(p_reason));
 return true;
end;$$;
revoke all on function public.yori_studio_queue(text,integer),public.yori_studio_original_focus(uuid),public.yori_studio_request_focus(uuid),public.yori_studio_list(text,text,text,integer),public.yori_studio_discussion_action(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.yori_studio_queue(text,integer),public.yori_studio_original_focus(uuid),public.yori_studio_request_focus(uuid),public.yori_studio_list(text,text,text,integer),public.yori_studio_discussion_action(text,uuid,text,text) to authenticated;
commit;
