/**
 * Public surface of `features/master-data`.
 *
 * Nothing outside this folder should import from a path deeper than this
 * barrel — that is what keeps a feature's internals free to change.
 */
export { MasterDataScreen } from './engine'
export { supplierConfig } from './configs'
export { useActiveOptions } from './hooks/use-master-data'
