/**
 * Public surface of `features/master-data/configs`.
 *
 * One file per entity. Six more to come — grades, machines, shifts, workers,
 * scrap reasons, tolerance rules — and each should be a config here and nothing
 * else. If one needs a change in `engine/`, the engine is wrong.
 */
export { supplierConfig } from './supplier'
