-- Down: 0001_extensions.sql
--
-- pgcrypto is intentionally NOT dropped: gen_random_uuid() is the default on
-- every primary key in the system, and dropping it would break inserts on any
-- table that survives this rollback.

drop extension if exists "pg_cron";
drop extension if exists "uuid-ossp";
