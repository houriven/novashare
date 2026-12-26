begin;
create table if not exists public.ns_messages (
 id uuid primary key default gen_random_uuid(), sender_id uuid not null references auth.users(id) on delete cascade, recipient_id uuid not null references auth.users(id) on delete cascade,
 body text not null check (char_length(body) between 1 and 2000), created_at timestamptz not null default now(), read_at timestamptz, check(sender_id<>recipient_id));
create index if not exists ns_messages_sender on public.ns_messages(sender_id,created_at desc);
create index if not exists ns_messages_recipient on public.ns_messages(recipient_id,created_at desc);
create table if not exists public.ns_message_blocks(blocker_id uuid not null references auth.users(id) on delete cascade, blocked_id uuid not null references auth.users(id) on delete cascade, primary key(blocker_id,blocked_id),check(blocker_id<>blocked_id));
alter table public.ns_messages enable row level security;
alter table public.ns_message_blocks enable row level security;
revoke all on public.ns_messages,public.ns_message_blocks from public,anon,authenticated;
grant select on public.ns_messages to authenticated;
grant select,insert,delete on public.ns_message_blocks to authenticated;
grant select,insert on public.ns_messages to service_role;
grant select on public.ns_message_blocks to service_role;
drop policy if exists ns_message_read on public.ns_messages;
create policy ns_message_read on public.ns_messages for select to authenticated using (not coalesce((auth.jwt()->>'is_anonymous')::boolean,false) and auth.uid() in(sender_id,recipient_id));
drop policy if exists ns_block_own on public.ns_message_blocks;
create policy ns_block_own on public.ns_message_blocks for all to authenticated using (auth.uid()=blocker_id and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false)) with check (auth.uid()=blocker_id and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false));
create or replace function public.ns_read_messages(p_peer uuid) returns void language sql security definer set search_path='' as $$ update public.ns_messages set read_at=now() where recipient_id=auth.uid() and sender_id=p_peer and read_at is null and not coalesce((auth.jwt()->>'is_anonymous')::boolean,false); $$;
revoke all on function public.ns_read_messages(uuid) from public,anon;
grant execute on function public.ns_read_messages(uuid) to authenticated;
create or replace function public.ns_send_checked(p_sender uuid,p_recipient uuid,p_body text) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; begin
 if p_sender=p_recipient or not exists(select 1 from public.profiles where id=p_recipient) then raise exception 'Invalid recipient'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_sender::text,0));
 if exists(select 1 from public.ns_message_blocks where (blocker_id=p_sender and blocked_id=p_recipient) or (blocker_id=p_recipient and blocked_id=p_sender)) then raise exception 'Messaging unavailable'; end if;
 if (select count(*) from public.ns_messages where sender_id=p_sender and created_at>now()-interval '1 minute')>=5 or (select count(*) from public.ns_messages where sender_id=p_sender and created_at>now()-interval '24 hours')>=100 then raise exception 'Rate limit'; end if;
 insert into public.ns_messages(sender_id,recipient_id,body) values(p_sender,p_recipient,p_body) returning id into result; return result;
end; $$;
revoke all on function public.ns_send_checked(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.ns_send_checked(uuid,uuid,text) to service_role;
create table if not exists public.ns_message_attempts(sender_id uuid primary key references auth.users(id) on delete cascade, minute_start timestamptz not null, minute_count integer not null, day_start timestamptz not null, day_count integer not null);
alter table public.ns_message_attempts enable row level security;
revoke all on public.ns_message_attempts from public,anon,authenticated;
create or replace function public.ns_reserve_message_attempt(p_sender uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare a public.ns_message_attempts%rowtype; begin
 perform pg_advisory_xact_lock(hashtextextended(p_sender::text,0));
 insert into public.ns_message_attempts values(p_sender,now(),0,now(),0) on conflict do nothing;
 select * into a from public.ns_message_attempts where sender_id=p_sender;
 if a.minute_start<=now()-interval '1 minute' then a.minute_start=now();a.minute_count=0;end if;
 if a.day_start<=now()-interval '24 hours' then a.day_start=now();a.day_count=0;end if;
 if a.minute_count>=5 or a.day_count>=100 then return false;end if;
 update public.ns_message_attempts set minute_start=a.minute_start,minute_count=a.minute_count+1,day_start=a.day_start,day_count=a.day_count+1 where sender_id=p_sender;
 return true;
end; $$;
revoke all on function public.ns_reserve_message_attempt(uuid) from public,anon,authenticated;
grant execute on function public.ns_reserve_message_attempt(uuid) to service_role;
create or replace function public.ns_message_conversations(p_offset integer default 0) returns table(peer_id uuid,body text,created_at timestamptz,unread bigint) language sql stable security invoker set search_path='' as $$
with own as (select case when m.sender_id=auth.uid() then m.recipient_id else m.sender_id end as peer,m.* from public.ns_messages m where auth.uid() in(m.sender_id,m.recipient_id)), ranked as (select own.*,row_number() over(partition by peer order by own.created_at desc,own.id desc) as rn,count(*) filter(where recipient_id=auth.uid() and read_at is null) over(partition by peer) as unread_count from own) select peer,ranked.body,ranked.created_at,unread_count from ranked where rn=1 order by ranked.created_at desc,peer limit 50 offset greatest(p_offset,0);
$$;
revoke all on function public.ns_message_conversations(integer) from public,anon;
grant execute on function public.ns_message_conversations(integer) to authenticated;
commit;
