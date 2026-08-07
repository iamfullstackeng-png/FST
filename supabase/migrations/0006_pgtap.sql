-- 0006_pgtap.sql
--
-- pgTAP, the assertion framework every database test in supabase/tests/ is
-- written against. Run them with `pnpm db:test`.
--
-- Layer 1's whole premise is that the database refuses invalid data. That claim
-- is only worth something if it is tested from inside the database, as the roles
-- that will actually connect. A test suite that runs in the application layer
-- proves the application behaves, not that the constraint holds -- and the
-- constraint is the deliverable.
--
-- This extension ships in migrations rather than a test-only path because
-- `supabase db reset` applies exactly one migration set. It creates no tables
-- and no policies; it only adds assertion functions.

create extension if not exists "pgtap" with schema extensions;

comment on extension "pgtap" is
  'Assertion framework for supabase/tests/. Every CHECK, FK and policy in Layer 1 has a rejection test.';
