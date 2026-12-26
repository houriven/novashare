-- Preserve the existing auth.users profile-creation trigger and all existing rows.
-- Set the nickname from registration metadata only on INSERT of a new profile.
begin;
create or replace function public.nova_signup_profile_nickname()
returns trigger language plpgsql security definer set search_path = '' as $$
declare requested text;
begin
  select btrim(u.raw_user_meta_data ->> 'nickname') into requested
  from auth.users u where u.id = new.id;
  if requested is not null and char_length(requested) between 1 and 30 then
    new.nickname := requested;
  else
    -- Do not expose the email address or its local part in a public profile.
    new.nickname := '用户-' || left(new.id::text, 8);
  end if;
  return new;
end;
$$;
revoke all on function public.nova_signup_profile_nickname() from public, anon, authenticated;
drop trigger if exists nova_signup_profile_nickname on public.profiles;
create trigger nova_signup_profile_nickname before insert on public.profiles
for each row execute function public.nova_signup_profile_nickname();
commit;
