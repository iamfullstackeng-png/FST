/**
 * Public surface of `features/approvals`.
 *
 * DP-01 M14: the pending queue sorted by severity, card detail with derived
 * figures marked, approve/reject with an Urdu note, and the shift summary.
 */
export { ApprovalsPage } from './ApprovalsPage'
export { ApprovalQueue, QueueCountBadge } from './ApprovalQueue'
export { CardDetail } from './CardDetail'
export { ShiftSummary } from './ShiftSummary'
export { signIn, signOut } from './api'
export type { QueueRow, ReviewRow, ShiftSummaryRow } from './types'
