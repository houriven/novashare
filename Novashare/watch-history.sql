begin;
create table if not exists public.watch_history (
    user_id uuid not null references auth.users(id) on delete cascade,
    video_id uuid not null references public.videos(id) on delete cascade,
    watched_at timestamptz not null default now(),
    primary key (user_id, video_id)
);
alter table public.watch_history enable row level security;
revoke all on public.watch_history from public, anon, authenticated;
grant select, insert, update, delete on public.watch_history to authenticated;
drop policy if exists "Own watch history" on public.watch_history;
create policy "Own watch history" on public.watch_history
for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
create index if not exists watch_history_recent_idx
on public.watch_history(user_id, watched_at desc);
commit;
