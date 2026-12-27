-- Run in Supabase SQL Editor. No existing tables or policies are changed.
begin;
create table if not exists public.yv_voice_rooms (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null,
 topic text not null check(topic in ('游戏闲聊','动漫影视','创作交流','自由聊天')),
 created_at timestamptz not null default now(), expires_at timestamptz not null default (now()+interval '1 hour'), closed boolean not null default false
);
create table if not exists public.yv_voice_bans(room_id uuid references public.yv_voice_rooms(id) on delete cascade, user_id uuid not null, primary key(room_id,user_id));
create table if not exists public.yv_voice_attempts(user_id uuid not null, at timestamptz not null default now());
create index if not exists yv_voice_attempts_idx on public.yv_voice_attempts(user_id,at);
alter table public.yv_voice_rooms enable row level security;
alter table public.yv_voice_bans enable row level security;
alter table public.yv_voice_attempts enable row level security;
revoke all on public.yv_voice_rooms,public.yv_voice_bans,public.yv_voice_attempts from public,anon,authenticated;
grant select,insert,update,delete on public.yv_voice_rooms,public.yv_voice_bans,public.yv_voice_attempts to service_role;
create or replace function public.yv_voice_reserve(p_user uuid,p_topic text default null) returns uuid language plpgsql security invoker set search_path=public as $$
declare rid uuid;
begin
 perform pg_advisory_xact_lock(724019);
 delete from public.yv_voice_attempts where at < now()-interval '1 day';
 if (select count(*) from public.yv_voice_attempts where user_id=p_user and at>now()-interval '1 minute')>=12 then raise exception 'VOICE_LIMIT'; end if;
 if p_topic is not null then
  if (select count(*) from public.yv_voice_rooms where not closed and expires_at>now())>=3 or exists(select 1 from public.yv_voice_rooms where owner_id=p_user and not closed and expires_at>now()) or (select count(*) from public.yv_voice_rooms where owner_id=p_user and created_at>now()-interval '1 day')>=3 then raise exception 'VOICE_ROOM_LIMIT'; end if;
  insert into public.yv_voice_rooms(owner_id,topic) values(p_user,p_topic) returning id into rid;
 end if;
 insert into public.yv_voice_attempts(user_id) values(p_user);
 return rid;
end;$$;
revoke all on function public.yv_voice_reserve(uuid,text) from public,anon,authenticated;
grant execute on function public.yv_voice_reserve(uuid,text) to service_role;
commit;
