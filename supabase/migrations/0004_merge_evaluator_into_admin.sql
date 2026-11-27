-- Merge the evaluator role into admin: roles are now candidate | admin.
-- Existing evaluators become admins (the backend also reads any leftover 'evaluator' token as admin).

update auth.users
   set raw_app_meta_data = raw_app_meta_data || jsonb_build_object('role', 'admin')
 where raw_app_meta_data ->> 'role' = 'evaluator';

update public.profiles set role = 'admin', updated_at = now() where role = 'evaluator';

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('candidate', 'admin'));

-- problems created by former evaluators are credited to an admin
update public.challenges
   set data = jsonb_set(data::jsonb, '{creator,role}', '"admin"')::text
 where data::jsonb -> 'creator' ->> 'role' = 'evaluator';

create or replace function public.is_staff() returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') in ('admin', 'evaluator'), false);  -- 'evaluator' = legacy tokens
$$;

create or replace function public.set_user_role(user_email text, new_role text) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if new_role not in ('candidate', 'admin') then
    raise exception 'role must be candidate or admin';
  end if;
  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', new_role)
   where email = user_email;
  if not found then
    raise exception 'no user with email %', user_email;
  end if;
  update public.profiles set role = new_role, updated_at = now() where email = user_email;
end;
$$;

revoke execute on function public.set_user_role(text, text) from public, anon, authenticated;
