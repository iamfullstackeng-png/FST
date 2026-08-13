/**
 * Public surface of `features/process-log`.
 *
 * One component with three entry points — the lots browser, the approval queue
 * and item 8's coil history. Nothing outside this folder should import deeper
 * than this barrel.
 */
export { ProcessLog } from './ProcessLog'
export type { ProcessLogEntry, ReasonCode } from './api'
