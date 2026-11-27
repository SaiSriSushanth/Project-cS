-- CodeSavant: user profiles + roles on top of Supabase Auth.
-- Roles live in auth.users.raw_app_meta_data->>'role' so they are carried in the JWT
-- (app_metadata) and cannot be changed by users themselves. public.profiles mirrors them for display.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'candidate' check (role in ('candidate', 'evaluator', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- staff check reads the JWT, not the table (no recursive RLS lookups)
create or replace function public.is_staff() returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') in ('admin', 'evaluator'), false);
$$;

drop policy if exists "profiles: read own" on public.profiles;
create policy "profiles: read own" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);

drop policy if exists "profiles: staff read all" on public.profiles;
create policy "profiles: staff read all" on public.profiles
  for select to authenticated using ((select public.is_staff()));

drop policy if exists "profiles: update own name" on public.profiles;
create policy "profiles: update own name" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- users may edit their name, never their role or email
revoke update on public.profiles from authenticated;
grant update (full_name, updated_at) on public.profiles to authenticated;

-- create a profile for every new sign-up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1)),
    coalesce(new.raw_app_meta_data ->> 'role', 'candidate')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- promote/demote a user (run from the SQL editor or with service-role access only)
create or replace function public.set_user_role(user_email text, new_role text) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if new_role not in ('candidate', 'evaluator', 'admin') then
    raise exception 'role must be candidate, evaluator or admin';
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
