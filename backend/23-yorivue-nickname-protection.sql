-- Run only if 17-registration-rules.sql has already been applied. No profile rows are changed.
begin;
create or replace function public.nova_nickname_allowed(v text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(char_length(btrim(v)) between 1 and 30
    and public.nova_nickname_key(v) <> ''
    and v !~ '[[:cntrl:]]'
    and v !~ U&'[\200B-\200F\202A-\202E\2060-\206F\FEFF]'
    and public.nova_nickname_key(v) !~ '(yorivue|novashare|houriven|管理员|开发者|官方|客服|admin|moderator|support|staff|developer)', false);
$$;
commit;
