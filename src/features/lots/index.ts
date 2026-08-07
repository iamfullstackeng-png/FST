/**
 * Public surface of `features/lots`.
 *
 * Nothing outside this folder should import from a path deeper than this
 * barrel — that is what keeps a feature's internals free to change.
 *
 * DP-01 M08 Part E: lot browser, genealogy tree, lot detail. QR labels (M09)
 * and the scanner land here too.
 */
export { LotsPage } from './LotsPage'
export { LotBrowser } from './LotBrowser'
export { LotDetail } from './LotDetail'
export { GenealogyTree } from './GenealogyTree'
export { signIn, signOut } from './api'
export type { LotFilters, LotRow, GenealogyRow, Machine } from './types'
