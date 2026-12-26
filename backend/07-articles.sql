begin;
-- Requires public.novashare_is_admin() and profiles from previous updates.
create table if not exists public.article_posts (
 id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete set null,
 mode text not null check(mode in ('external','original')),
 title text not null check(char_length(trim(title)) between 1 and 300),
 author text not null check(char_length(trim(author)) between 1 and 100),
 description text not null default '' check(char_length(description)<=2000),
 body text not null default '' check(char_length(body)<=30000),
 category text not null check(char_length(trim(category)) between 1 and 60),
 tags text[] not null default '{}' check(cardinality(tags)<=12 and char_length(array_to_string(tags,','))<=600),
 source_url text check(source_url is null or (source_url ~ '^https://' and char_length(source_url)<=2000)),
 preview_url text check(preview_url is null or (preview_url ~ '^https://' and char_length(preview_url)<=2000)),
 rights_confirmed boolean not null check(rights_confirmed),
 status text not null default 'review' check(status in ('review','published','hidden','rejected')),
 created_at timestamptz not null default now(),
 check((mode='external' and source_url is not null and body='') or (mode='original' and source_url is null and preview_url is null and char_length(trim(body))>0))
);
create index if not exists ns_article_status_idx on public.article_posts(status,created_at desc);
create index if not exists ns_article_user_idx on public.article_posts(user_id,created_at desc);
create or replace function public.ns_article_prepare() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.user_id is distinct from auth.uid() or new.user_id is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Sign in required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 766));
  if (select count(*) from public.article_posts where user_id=new.user_id and created_at>now()-interval '1 day')>=10 then raise exception 'Daily article submission limit reached'; end if;
  new.status:='review';
 elsif not coalesce(public.novashare_is_admin(),false) then
  if old.user_id is distinct from auth.uid() or old.status='hidden' then raise exception 'Not editable'; end if;
  new.status:='review';
 elsif new.user_id=auth.uid() and new.status=old.status and (new.title,new.author,new.description,new.body,new.category,new.tags,new.source_url,new.preview_url) is distinct from (old.title,old.author,old.description,old.body,old.category,old.tags,old.source_url,old.preview_url) then
  new.status:='review';
 end if;
 if new.mode='original' and (tg_op='INSERT' or not coalesce(public.novashare_is_admin(),false)) then
  select coalesce(nullif(trim(nickname),''),'新成员') into new.author from public.profiles where id=new.user_id;
  new.author:=coalesce(new.author,'新成员');
 end if;
 return new;
end $$;
revoke all on function public.ns_article_prepare() from public,anon,authenticated;
drop trigger if exists ns_article_prepare on public.article_posts;
create trigger ns_article_prepare before insert or update of title,author,description,body,category,tags,source_url,preview_url,rights_confirmed,status on public.article_posts for each row execute function public.ns_article_prepare();
alter table public.article_posts enable row level security;
revoke all on public.article_posts from public,anon,authenticated;
grant select on public.article_posts to anon,authenticated;
grant insert(user_id,mode,title,author,description,body,category,tags,source_url,preview_url,rights_confirmed) on public.article_posts to authenticated;
grant update(title,author,description,body,category,tags,source_url,preview_url,rights_confirmed,status) on public.article_posts to authenticated;
grant delete on public.article_posts to authenticated;
drop policy if exists ns_article_read on public.article_posts;
create policy ns_article_read on public.article_posts for select to anon,authenticated using(status='published' or user_id=(select auth.uid()) or (select public.novashare_is_admin()));
drop policy if exists ns_article_insert on public.article_posts;
create policy ns_article_insert on public.article_posts for insert to authenticated with check(user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and status='review');
drop policy if exists ns_article_update on public.article_posts;
create policy ns_article_update on public.article_posts for update to authenticated using((select public.novashare_is_admin()) or (user_id=(select auth.uid()) and status<>'hidden' and coalesce(auth.jwt()->>'is_anonymous','false')='false')) with check((select public.novashare_is_admin()) or (user_id=(select auth.uid()) and status='review' and coalesce(auth.jwt()->>'is_anonymous','false')='false'));
drop policy if exists ns_article_delete on public.article_posts;
create policy ns_article_delete on public.article_posts for delete to authenticated using((select public.novashare_is_admin()));
create table if not exists public.article_comments(id uuid primary key default gen_random_uuid(),article_id uuid not null references public.article_posts(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,body text not null check(char_length(trim(body)) between 1 and 2000),created_at timestamptz not null default now());
create index if not exists ns_article_comment_idx on public.article_comments(article_id,created_at);
alter table public.article_comments enable row level security;
revoke all on public.article_comments from public,anon,authenticated;
grant select on public.article_comments to anon,authenticated;
grant insert(article_id,user_id,body) on public.article_comments to authenticated;
grant delete on public.article_comments to authenticated;
drop policy if exists ns_article_comment_read on public.article_comments;
create policy ns_article_comment_read on public.article_comments for select to anon,authenticated using(exists(select 1 from public.article_posts p where p.id=article_comments.article_id and p.status='published') or (select public.novashare_is_admin()));
drop policy if exists ns_article_comment_insert on public.article_comments;
create policy ns_article_comment_insert on public.article_comments for insert to authenticated with check(user_id=(select auth.uid()) and coalesce(auth.jwt()->>'is_anonymous','false')='false' and exists(select 1 from public.article_posts p where p.id=article_comments.article_id and p.status='published'));
drop policy if exists ns_article_comment_delete on public.article_comments;
create policy ns_article_comment_delete on public.article_comments for delete to authenticated using(user_id=(select auth.uid()) or (select public.novashare_is_admin()));
commit;
