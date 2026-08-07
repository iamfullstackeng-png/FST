-- Down: 0002_enums.sql
--
-- Fails if any column still uses these types. That is correct -- dropping a
-- type out from under a live column should not be possible.

drop type if exists pipe_shape;
drop type if exists rust_condition;
drop type if exists user_role;
drop type if exists job_card_status;
drop type if exists lot_status;
drop type if exists lot_type;
drop type if exists process_type;
