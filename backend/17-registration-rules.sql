-- Run after 16-signup-nickname.sql. Existing accounts are preserved.
begin;
lock table public.profiles in share row exclusive mode;
create or replace function public.nova_nickname_key(v text) returns text
language sql immutable strict set search_path = '' as $$
  select lower(regexp_replace(normalize(btrim(v), NFKC), '[[:space:]]+', '', 'g'));
$$;
-- Stop safely if old profiles already conflict; do not rename anyone automatically.
do $$ begin
  if exists (select 1 from public.profiles group by public.nova_nickname_key(nickname) having count(*) > 1) then
    raise exception 'Existing duplicate nicknames: resolve them before installing registration rules';
  end if;
end $$;
create unique index if not exists nova_profiles_nickname_unique on public.profiles (public.nova_nickname_key(nickname));
create or replace function public.nova_nickname_allowed(v text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(char_length(btrim(v)) between 1 and 30
    and public.nova_nickname_key(v) <> ''
    and v !~ '[[:cntrl:]]'
    and v !~ U&'[\200B-\200F\202A-\202E\2060-\206F\FEFF]'
    and public.nova_nickname_key(v) !~ '(novashare|houriven|管理员|开发者|官方|客服|admin|moderator|support|staff|developer)', false);
$$;
create or replace function public.nova_signup_profile_nickname() returns trigger
language plpgsql security definer set search_path = '' as $$
declare requested text;
begin
  if tg_op = 'INSERT' then
    select btrim(u.raw_user_meta_data ->> 'nickname') into requested from auth.users u where u.id = new.id;
    new.nickname := coalesce(nullif(requested,''), '用户-' || new.id::text);
    if requested is null or requested = '' then new.nickname := '用户-' || left(new.id::text, 26); end if;
  elsif new.nickname is not distinct from old.nickname then return new;
  end if;
  new.nickname := btrim(new.nickname);
  if not public.nova_nickname_allowed(new.nickname) then
    raise exception using errcode='23514', message='NOVASHARE_NICKNAME_INVALID';
  end if;
  return new;
end; $$;
revoke all on function public.nova_signup_profile_nickname() from public, anon, authenticated;
drop trigger if exists nova_signup_profile_nickname on public.profiles;
create trigger nova_signup_profile_nickname before insert or update of nickname on public.profiles
for each row execute function public.nova_signup_profile_nickname();
create or replace function public.nova_check_nickname(v text) returns text
language sql stable security definer set search_path = '' as $$
 select case when not public.nova_nickname_allowed(v) then 'invalid'
 when exists(select 1 from public.profiles p where public.nova_nickname_key(p.nickname)=public.nova_nickname_key(v) and p.id is distinct from auth.uid()) then 'taken'
 else 'ok' end;
$$;
revoke all on function public.nova_check_nickname(text) from public;
grant execute on function public.nova_check_nickname(text) to anon, authenticated;
commit;
