/**
 * Public surface of `features/master-data/engine`.
 *
 * The generic list-and-drawer the README has always promised. One screen, one
 * config per entity — see `engine/types.ts` for what a config may say and what
 * it deliberately cannot (there is no delete verb).
 */
export { MasterDataScreen } from './MasterDataScreen'
export { defineMasterDataConfig, MasterDataConfigError } from './types'
export type { MasterDataConfig, MasterDataField, FieldKind } from './types'
