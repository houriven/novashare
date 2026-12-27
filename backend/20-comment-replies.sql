-- Run after 18-all-content-comments.sql. Existing comments remain intact.
begin;
alter table public.video_comments add column if not exists parent_id uuid;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.video_comments'::regclass and conname='ns_video_reply_parent_fk') then
 alter table public.video_comments add constraint ns_video_reply_parent_fk foreign key(parent_id) references public.video_comments(id) on delete set null;
 end if;
end $$;
create index if not exists ns_video_reply_parent_idx on public.video_comments(parent_id);
create or replace function public.ns_video_reply_check() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.parent_id is not null and (new.parent_id=new.id or not exists(select 1 from public.video_comments p where p.id=new.parent_id and p.video_id=new.video_id and p.parent_id is null)) then
 raise exception 'Invalid comment reply' using errcode='23514';
 end if;
 return new;
end $$;
drop trigger if exists ns_reply_check on public.video_comments;
create trigger ns_reply_check before insert on public.video_comments for each row execute function public.ns_video_reply_check();
grant insert(parent_id) on public.video_comments to authenticated;
alter table public.image_comments add column if not exists parent_id uuid;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.image_comments'::regclass and conname='ns_image_reply_parent_fk') then
 alter table public.image_comments add constraint ns_image_reply_parent_fk foreign key(parent_id) references public.image_comments(id) on delete set null;
 end if;
end $$;
create index if not exists ns_image_reply_parent_idx on public.image_comments(parent_id);
create or replace function public.ns_image_reply_check() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.parent_id is not null and (new.parent_id=new.id or not exists(select 1 from public.image_comments p where p.id=new.parent_id and p.image_id=new.image_id and p.parent_id is null)) then
 raise exception 'Invalid comment reply' using errcode='23514';
 end if;
 return new;
end $$;
drop trigger if exists ns_reply_check on public.image_comments;
create trigger ns_reply_check before insert on public.image_comments for each row execute function public.ns_image_reply_check();
grant insert(parent_id) on public.image_comments to authenticated;
alter table public.article_comments add column if not exists parent_id uuid;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.article_comments'::regclass and conname='ns_article_reply_parent_fk') then
 alter table public.article_comments add constraint ns_article_reply_parent_fk foreign key(parent_id) references public.article_comments(id) on delete set null;
 end if;
end $$;
create index if not exists ns_article_reply_parent_idx on public.article_comments(parent_id);
create or replace function public.ns_article_reply_check() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.parent_id is not null and (new.parent_id=new.id or not exists(select 1 from public.article_comments p where p.id=new.parent_id and p.article_id=new.article_id and p.parent_id is null)) then
 raise exception 'Invalid comment reply' using errcode='23514';
 end if;
 return new;
end $$;
drop trigger if exists ns_reply_check on public.article_comments;
create trigger ns_reply_check before insert on public.article_comments for each row execute function public.ns_article_reply_check();
grant insert(parent_id) on public.article_comments to authenticated;
commit;
