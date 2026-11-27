-- Karma for solving problems: one 'solve' award per person per problem, enforced by the database.
-- (The backend also applies this on startup via PG_SCHEMA in backend/app/db.py.)
alter table public.karma_events add column if not exists challenge_id text;
create unique index if not exists ux_karma_solve on public.karma_events(user_id, challenge_id) where kind = 'solve';
