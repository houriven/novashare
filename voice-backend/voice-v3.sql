-- Upgrade existing voice schema from V1/V2. Run once before deploying V3.
-- Preserve existing records, permissions, and legacy topics.
begin;
alter table public.yv_voice_rooms drop constraint if exists yv_voice_rooms_topic_check;
alter table public.yv_voice_rooms add constraint yv_voice_rooms_topic_check check (topic in ('独立游戏开发','影视与动画','思想与理论','音乐与艺术','技术与科学','自由交流','游戏闲聊','动漫影视','创作交流','自由聊天'));
create or replace function public.yv_voice_reserve(p_user uuid,p_topic text default null) returns uuid language plpgsql security invoker set search_path=public as $$
declare rid uuid;
begin
 perform pg_advisory_xact_lock(724019);
 delete from public.yv_voice_attempts where at < now()-interval '1 day';
 if (select count(*) from public.yv_voice_attempts where user_id=p_user and at>now()-interval '1 minute')>=12 then raise exception 'VOICE_LIMIT'; end if;
 if p_topic is not null then
  if p_topic not in ('独立游戏开发','影视与动画','思想与理论','音乐与艺术','技术与科学','自由交流') then raise exception 'VOICE_INVALID_TOPIC'; end if;
  if (select count(*) from public.yv_voice_rooms where not closed and expires_at>now())>=6 or exists(select 1 from public.yv_voice_rooms where owner_id=p_user and not closed and expires_at>now()) or (select count(*) from public.yv_voice_rooms where owner_id=p_user and created_at>now()-interval '1 day')>=3 then raise exception 'VOICE_ROOM_LIMIT'; end if;
  insert into public.yv_voice_rooms(owner_id,topic) values(p_user,p_topic) returning id into rid;
 end if;
 insert into public.yv_voice_attempts(user_id) values(p_user);
 return rid;
end;$$;
revoke all on function public.yv_voice_reserve(uuid,text) from public,anon,authenticated;
grant execute on function public.yv_voice_reserve(uuid,text) to service_role;
commit;
