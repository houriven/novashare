-- Requires 05-admin.sql; run in SQL Editor after backup.
begin;
alter table public.videos add column if not exists original_owner_id uuid references auth.users(id) on delete set null;
alter table public.videos enable row level security;
-- Keep the existing administrator-only direct import model.
drop policy if exists novashare_admin_insert_guard on public.videos;
create policy novashare_admin_insert_guard on public.videos as restrictive for insert to authenticated with check (public.novashare_is_admin());
create table if not exists public.original_video_submissions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
 src text not null, title text not null check (char_length(trim(title)) between 1 and 300), note text not null default '' check (char_length(note)<=2000),
 status text not null default 'pending' check (status in ('pending','approved','rejected')),
 video_id uuid references public.videos(id) on delete set null, created_at timestamptz not null default now()
);
alter table public.original_video_submissions enable row level security;
revoke all on public.original_video_submissions from public, anon, authenticated;
grant select on public.original_video_submissions to authenticated;
drop policy if exists original_video_own_read on public.original_video_submissions;
create policy original_video_own_read on public.original_video_submissions for select to authenticated using (user_id=(select auth.uid()));
create unique index if not exists original_video_pending_unique on public.original_video_submissions(user_id,src) where status='pending';
create or replace function public.novashare_submit_original_video(p_src text,p_title text,p_note text) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); result uuid;
begin
 if uid is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Login required' using errcode='42501'; end if;
 if p_src is null or p_src !~ '^https://(www\.bilibili\.com/video/BV[A-Za-z0-9]{10}/|www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}|www\.nicovideo\.jp/watch/(sm|so|nm)[0-9]{1,20}|www\.douyin\.com/video/[0-9]{10,25})$' then raise exception 'Invalid video URL'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text,0));
 if (select count(*) from public.original_video_submissions where user_id=uid and created_at>now()-interval '24 hours')>=10 then raise exception 'Daily submission limit reached'; end if;
 insert into public.original_video_submissions(user_id,src,title,note) values(uid,p_src,trim(p_title),coalesce(p_note,'')) returning id into result;return result;
end;$$;
create or replace function public.novashare_admin_original_video_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(to_jsonb(q)) from (select s.id,s.src,s.title,s.note,s.created_at,coalesce(p.nickname,'未知用户') as nickname from public.original_video_submissions s left join public.profiles p on p.id=s.user_id where s.status='pending' order by s.created_at,s.id limit 100) q),'[]'::jsonb);
end;$$;
create or replace function public.novashare_admin_review_original_video(p_id uuid,p_action text) returns boolean
language plpgsql security definer set search_path='' as $$
declare s public.original_video_submissions%rowtype; vid uuid; owner_id uuid;
begin
 if not public.novashare_is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
 select * into s from public.original_video_submissions where id=p_id and status='pending' for update;
 if not found then raise exception 'Pending submission not found'; end if;
 if p_action='reject' then update public.original_video_submissions set status='rejected' where id=p_id;return true; end if;
 if p_action is distinct from 'approve' then raise exception 'Invalid action'; end if;
 select id,original_owner_id into vid,owner_id from public.videos where src=s.src for update;
 if not found then raise exception '请先通过管理员收录工具收录同一视频，再审核通过'; end if;
 if owner_id is not null and owner_id<>s.user_id then raise exception '此视频已归属另一位原创投稿人'; end if;
 update public.videos set original_owner_id=s.user_id where id=vid;
 update public.original_video_submissions set status='approved',video_id=vid where id=p_id;return true;
end;$$;
revoke all on function public.novashare_submit_original_video(text,text,text),public.novashare_admin_original_video_queue(),public.novashare_admin_review_original_video(uuid,text) from public,anon,authenticated;
grant execute on function public.novashare_submit_original_video(text,text,text),public.novashare_admin_original_video_queue(),public.novashare_admin_review_original_video(uuid,text) to authenticated;
commit;
