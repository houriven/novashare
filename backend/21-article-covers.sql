-- Requires 07-articles.sql and subsequent article/owner migrations.
begin;
create table if not exists public.ns_article_cover_slots (
 path text primary key, owner_id uuid not null, created_at timestamptz not null default now(), retired boolean not null default false
);
alter table public.ns_article_cover_slots enable row level security;
revoke all on public.ns_article_cover_slots from public,anon,authenticated;
alter table public.article_posts add column if not exists cover_path text references public.ns_article_cover_slots(path);
create unique index if not exists ns_article_cover_unique on public.article_posts(cover_path) where cover_path is not null;
grant insert(cover_path), update(cover_path) on public.article_posts to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('novashare-article-covers','novashare-article-covers',false,1000000,array['image/jpeg']) on conflict(id) do update set public=false,file_size_limit=1000000,allowed_mime_types=array['image/jpeg'];
create or replace function public.ns_article_cover_reserve() returns text language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); p text;
begin
 if uid is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' or not exists(select 1 from auth.users where id=uid and email_confirmed_at is not null) then raise exception 'Verified login required'; end if;
 perform pg_catalog.pg_advisory_xact_lock(91823221);
 if (select count(*) from public.ns_article_cover_slots)>=100 then raise exception 'Article cover storage quota reached'; end if;
 if (select count(*) from public.ns_article_cover_slots where owner_id=uid)>=20 then raise exception 'Your article cover quota reached'; end if;
 p:=uid::text||'/'||gen_random_uuid()::text||'.jpg';
 insert into public.ns_article_cover_slots(path,owner_id) values(p,uid); return p;
end;$$;
revoke all on function public.ns_article_cover_reserve() from public,anon,authenticated;
grant execute on function public.ns_article_cover_reserve() to authenticated;
create or replace function public.ns_article_cover_access(p text,op text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.ns_article_cover_slots s where s.path=p and (
 (op='read' and (s.owner_id=auth.uid() or public.novashare_is_admin() or (not s.retired and exists(select 1 from public.article_posts a where a.cover_path=s.path and a.status='published')))) or
 (op='insert' and not s.retired and s.owner_id=auth.uid() and not exists(select 1 from public.article_posts a where a.cover_path=s.path)) or
 (op='delete' and s.retired and (s.owner_id=auth.uid() or public.novashare_is_admin()) and not exists(select 1 from public.article_posts a where a.cover_path=s.path))))
$$;
revoke all on function public.ns_article_cover_access(text,text) from public,anon,authenticated;
grant execute on function public.ns_article_cover_access(text,text) to anon,authenticated;
drop policy if exists ns_article_cover_read on storage.objects;
create policy ns_article_cover_read on storage.objects for select to anon,authenticated using(bucket_id='novashare-article-covers' and public.ns_article_cover_access(name,'read'));
drop policy if exists ns_article_cover_read_guard on storage.objects;
create policy ns_article_cover_read_guard on storage.objects as restrictive for select to anon,authenticated using(bucket_id<>'novashare-article-covers' or public.ns_article_cover_access(name,'read'));
drop policy if exists ns_article_cover_insert on storage.objects;
create policy ns_article_cover_insert on storage.objects for insert to authenticated with check(bucket_id='novashare-article-covers' and public.ns_article_cover_access(name,'insert'));
drop policy if exists ns_article_cover_insert_guard on storage.objects;
create policy ns_article_cover_insert_guard on storage.objects as restrictive for insert to anon,authenticated with check(bucket_id<>'novashare-article-covers' or public.ns_article_cover_access(name,'insert'));
drop policy if exists ns_article_cover_no_update on storage.objects;
create policy ns_article_cover_no_update on storage.objects as restrictive for update to anon,authenticated using(bucket_id<>'novashare-article-covers') with check(bucket_id<>'novashare-article-covers');
drop policy if exists ns_article_cover_delete on storage.objects;
create policy ns_article_cover_delete on storage.objects for delete to authenticated using(bucket_id='novashare-article-covers' and public.ns_article_cover_access(name,'delete'));
drop policy if exists ns_article_cover_delete_guard on storage.objects;
create policy ns_article_cover_delete_guard on storage.objects as restrictive for delete to anon,authenticated using(bucket_id<>'novashare-article-covers' or public.ns_article_cover_access(name,'delete'));
create or replace function public.ns_article_cover_validate() returns trigger language plpgsql security definer set search_path='' as $$
declare s public.ns_article_cover_slots%rowtype;
begin
 if tg_op='UPDATE' then if new.cover_path is not distinct from old.cover_path then return new; end if; end if;
 if new.cover_path is not null then
  select * into s from public.ns_article_cover_slots where path=new.cover_path for update;
  if not found or s.retired or s.owner_id is distinct from new.user_id or not exists(select 1 from storage.objects where bucket_id='novashare-article-covers' and name=new.cover_path) then raise exception 'Invalid article cover'; end if;
 end if;
 new.status:='review'; return new;
end;$$;
drop trigger if exists ns_article_cover_validate on public.article_posts;
create trigger ns_article_cover_validate before insert or update of cover_path on public.article_posts for each row execute function public.ns_article_cover_validate();
create or replace function public.ns_article_cover_retire() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then if new.cover_path is not distinct from old.cover_path then return new; end if; end if;
 if old.cover_path is not null then update public.ns_article_cover_slots set retired=true where path=old.cover_path; end if;
 if tg_op='DELETE' then return old; end if; return new;
end;$$;
drop trigger if exists ns_article_cover_retire on public.article_posts;
create trigger ns_article_cover_retire after update of cover_path or delete on public.article_posts for each row execute function public.ns_article_cover_retire();
revoke all on function public.ns_article_cover_validate(),public.ns_article_cover_retire() from public,anon,authenticated;
-- Retire only unreferenced slots; interrupted uploads become collectible after one hour.
create or replace function public.ns_article_cover_collect(p_path text default null) returns setof text language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); adm boolean:=coalesce(public.novashare_is_admin(),false); s record;
begin
 if uid is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Login required'; end if;
 for s in select path from public.ns_article_cover_slots where (owner_id=uid or adm) and (retired or created_at<now()-interval '1 hour' or (p_path is not null and path=p_path and owner_id=uid)) for update loop
  if not exists(select 1 from public.article_posts where cover_path=s.path) then update public.ns_article_cover_slots set retired=true where path=s.path; return next s.path; end if;
 end loop;
end;$$;
create or replace function public.ns_article_cover_finish(p_path text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or coalesce(auth.jwt()->>'is_anonymous','false')='true' then raise exception 'Login required'; end if;
 delete from public.ns_article_cover_slots s where s.path=p_path and s.retired and (s.owner_id=auth.uid() or public.novashare_is_admin()) and not exists(select 1 from public.article_posts where cover_path=s.path) and not exists(select 1 from storage.objects where bucket_id='novashare-article-covers' and name=s.path);
 return found;
end;$$;
revoke all on function public.ns_article_cover_collect(text),public.ns_article_cover_finish(text) from public,anon,authenticated;
grant execute on function public.ns_article_cover_collect(text),public.ns_article_cover_finish(text) to authenticated;
commit;
