/**
 * Row shapes the approval screens read.
 *
 * Weights arrive as strings and stay strings until the moment they are
 * formatted. `pg` and PostgREST both hand back `numeric` as text, and parsing
 * it to a JavaScript number rounds it through a double — on a system whose one
 * rule is that weights balance, that is the wrong place to lose precision.
 */

export type ProcessType =
  'receipt' | 'hr_cutter' | 'pickling' | 'rolling' | 'slitting' | 'pipe_mill'
export type JobCardStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected'
export type ToleranceVerdict = 'ok' | 'reason_required' | 'approval_required'

export const PROCESS_ORDER: readonly ProcessType[] = [
  'receipt',
  'hr_cutter',
  'pickling',
  'rolling',
  'slitting',
  'pipe_mill',
]

export interface Machine {
  id: string
  code: string
  name_en: string
  name_ur: string
  process_type: ProcessType
}

/**
 * One row of public.v_job_card_review.
 *
 * Weights are NUMBERS. PostgREST emits `numeric` as a bare JSON number, not a
 * quoted string — measured against the live view, not assumed. `age` and
 * `shift_length` ARE strings: they are intervals, and PostgREST does quote
 * those. The two look alike in a row of JSON and are not interchangeable.
 */
export interface ReviewRow {
  job_card_id: string
  plant_id: string
  process_type: ProcessType
  machine_id: string
  shift_id: string
  worker_id: string
  shift_date: string
  started_at: string
  ended_at: string | null
  status: JobCardStatus
  input_kg: number
  output_kg: number
  scrap_kg: number
  /** NULL means "not recorded", which is not zero. Renders as an em dash. */
  loss_kg: number | null
  loss_pct: number | null
  condition_key: string
  has_bands: boolean
  /** NULL means no bands are configured. That is NOT a pass. */
  tolerance_verdict: ToleranceVerdict | null
  severity: number
  submitted_at: string
  derived_figures: string[]
  approved_by: string | null
  approved_at: string | null
  approved_by_name: string | null
  rejection_note: string | null
  machine_code: string
  machine_name_en: string
  machine_name_ur: string
  shift_code: string
  shift_name_en: string
  shift_name_ur: string
  shift_length: string
  worker_code: string
  worker_name: string
}

/** v_approval_queue adds the two age columns. */
export interface QueueRow extends ReviewRow {
  age: string
  escalated: boolean
}

export interface LotLine {
  weight_kg: number
  lot: {
    id: string
    lot_code: string
    lot_type: string
    weight_kg: number
    width_mm: number | null
    thickness_mm: number | null
  } | null
}

export interface ScrapRow {
  weight_kg: number
  is_derived: boolean
  note: string | null
  photo_path: string | null
  scrap_reason: { code: string; label_en: string; label_ur: string } | null
}

export interface DeviationRow {
  job_card_id: string
  shift_date: string
  process_type: ProcessType
  status: JobCardStatus
  loss_pct: number | null
  tolerance_verdict: ToleranceVerdict | null
  machine_code: string
  worker_code: string
}

export interface ShiftSummaryRow {
  plant_id: string
  shift_date: string
  shift_id: string
  shift_code: string
  shift_name_en: string
  shift_name_ur: string
  cards_total: number
  cards_pending: number
  cards_approved: number
  cards_rejected: number
  cards_draft: number
  input_kg: number
  output_kg: number
  scrap_kg: number
  loss_kg: number
}

export interface ShiftScrapRow {
  shift_date: string
  shift_id: string
  reason_code: string
  reason_label_en: string
  reason_label_ur: string
  is_derived: boolean
  weight_kg: number
}

/**
 * The em-dash rule, made binding at M05 and applying to every derived figure.
 *
 * NULL is "not recorded yet". 0 is "recorded, and it was nothing". Rendering
 * the first as the second lets a supervisor approve a card believing a weight
 * was captured when nothing was — on a system whose whole premise is that the
 * weights balance.
 */
export const EM_DASH = '—'

export function formatKg(value: number | null, digits = 3): string {
  if (value === null) return EM_DASH
  return value.toLocaleString('en', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function formatPct(value: number | null): string {
  if (value === null) return EM_DASH
  return `${value.toFixed(2)}%`
}

/** Maps the database verdict onto the three states ToleranceBadge renders. */
export function verdictTone(verdict: ToleranceVerdict | null): 'ok' | 'warn' | 'danger' {
  if (verdict === 'approval_required') return 'danger'
  if (verdict === 'reason_required') return 'warn'
  return 'ok'
}

/**
 * "3h 20m". Postgres hands intervals back as text in several shapes, so the
 * parsing is deliberately forgiving and falls back to showing what it was given
 * rather than a wrong number.
 */
export function formatAge(interval: string): string {
  const hms = /(-?\d+):(\d{2}):(\d{2})/.exec(interval)
  const days = /(-?\d+)\s+day/.exec(interval)
  if (hms === null && days === null) return interval

  const dayPart = days === null ? 0 : Number(days[1])
  const hourPart = hms === null ? 0 : Number(hms[1])
  const minutePart = hms === null ? 0 : Number(hms[2])

  const totalHours = dayPart * 24 + hourPart
  if (totalHours === 0) return `${minutePart}m`
  if (totalHours < 24) return `${totalHours}h ${minutePart}m`
  return `${Math.floor(totalHours / 24)}d ${totalHours % 24}h`
}
