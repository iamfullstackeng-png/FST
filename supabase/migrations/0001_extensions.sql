-- 0001_extensions.sql
--
-- Extensions required by the whole system. Idempotent: every statement is
-- IF NOT EXISTS, so re-running against a partially migrated database is safe.
--
-- Implements: SYSTEM_DESIGN §3 (architecture — Postgres is where logic lives).

-- gen_random_uuid(), crypt(), gen_salt() — the last two hash operator PINs.
-- SYSTEM_DESIGN §6: operators authenticate by PIN, never a password, and a PIN
-- is never stored in plain text.
create extension if not exists "pgcrypto" with schema extensions;

-- uuid_generate_v4() and friends. gen_random_uuid() from pgcrypto is the
-- default for id columns; uuid-ossp is present because the brief names it and
-- v5 namespacing may be wanted for deterministic lot codes later.
create extension if not exists "uuid-ossp" with schema extensions;

-- Scheduled jobs. Phase 1 has no cron work; it is installed now because
-- enabling it later on a populated production database needs a restart
-- (shared_preload_libraries), which means a maintenance window.
--
-- pg_cron can only be installed into one database on the cluster and requires
-- the library to be preloaded. Supabase local preloads it. If this fails on a
-- self-hosted target, drop this statement rather than the migration.
create extension if not exists "pg_cron" with schema extensions;

comment on extension "pgcrypto" is
  'Hashing for worker PINs (SYSTEM_DESIGN §6) and gen_random_uuid() for all primary keys.';
