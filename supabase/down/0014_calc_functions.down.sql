-- Down: 0014_calc_functions.sql
--
-- Dropping the calc schema is a destructive act once M03 exists: the balance
-- and derivation triggers call these functions. CASCADE is deliberately NOT
-- used -- if a trigger depends on them, this should fail and say so.

drop function if exists calc.mill_output(integer, numeric, numeric);
drop function if exists calc.kg_per_m(pipe_shape, numeric, numeric, numeric, numeric);
drop function if exists calc.strips_per_coil(numeric, numeric, numeric);
drop function if exists calc.strip_width(pipe_shape, numeric, numeric, numeric, numeric);
drop function if exists calc.width_split(numeric, numeric, numeric);
drop function if exists calc.coil_length(numeric, numeric, numeric);
drop function if exists calc.pi();
drop function if exists calc.steel_density();

drop schema if exists calc;
