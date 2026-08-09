import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { deriveFields } from '@/features/job-cards/engine/derive'
import type { JobCardConfig } from '@/features/job-cards/engine/types'
import { useAvailableLots, type LotRow } from '@/features/job-cards/hooks/use-available-lots'
import { useSaveJobCard } from '@/features/job-cards/hooks/use-save-job-card'
import { cn } from '@/shared/lib/utils'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'
import { SyncIndicator } from '@/shared/ui/sync-indicator'
import { FloorTopbar } from '@/shared/ui/topbar'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'
import { ViewportGuard } from '@/shared/ui/viewport-guard'
import { WeightDisplay } from '@/shared/ui/weight-display'

/**
 * One line of the live calculation panel.
 *
 * The em-dash rule applies here as hard as it does in WeightDisplay: a row with
 * no value yet shows `—`, never `0`. On a panel whose entire job is to show
 * that `input = output + scrap + loss`, a null rendering as zero would let an
 * operator watch an equation balance that has not been computed.
 */
function CalcRow({
  label,
  value,
  unit,
  suffix,
  emphasis = false,
  tone,
  last = false,
}: {
  label: string
  value: number | null
  unit: string
  suffix?: string
  /** The one row the operator is typing — tinted so it reads as theirs. */
  emphasis?: boolean
  tone?: 'warn'
  last?: boolean
}) {
  const ink = tone === 'warn' ? 'text-warn-ink' : emphasis ? 'text-primary-edge' : 'text-ink'
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-4 py-3',
        !last && 'border-b-(length:--rule) border-border-soft'
      )}
    >
      <dt className={cn('text-body', emphasis || tone ? cn('font-semibold', ink) : 'text-ink')}>
        {label}
      </dt>
      {/* The unit rides INSIDE the numeric run, and it is Latin "kg" in both
          languages — the way it is printed on the coil tag and the weighbridge
          slip. Putting Urdu prose in here scrambles under RTL: the isolate is
          LTR, so "کلوگرام" reordered the minus sign and the percent to the
          wrong end of the figure. Seen on screen; no test would have caught it,
          because the text content was correct in DOM order.

          No unit on an em dash. "— kg" reads as a measured nothing; the dash
          alone reads as "not yet", which is what it means. */}
      <dd data-numeric className={cn('text-h2 font-semibold', ink)}>
        {value === null ? '—' : `${value.toLocaleString('en-US')} ${unit}`}
        {value !== null && suffix !== undefined && ` ${suffix}`}
      </dd>
    </div>
  )
}

/**
 * The job card engine's operator surface.
 *
 * Renders whatever config it is given. Nothing in this file knows what pickling
 * is — DP-01 M11 adds five more configs and must not need to touch it.
 *
 * SYSTEM_DESIGN §8 layout: 48px status bar, lot context, 40px weight display,
 * live derived readout, 64px keypad, 72px save. No back button, no menu, no
 * navigation, and no hidden gestures — the triple-tap was a demo-shell
 * affordance and does not exist here.
 */

export interface JobCardScreenProps {
  config: JobCardConfig
  machineId: string
  shiftId: string
  /** Local mock of the tolerance bands, for the live verdict only. */
  evaluateTolerance: (lossPct: number) => 'ok' | 'warn' | 'danger'
  reasonCodeFor: (status: 'warn' | 'danger') => string
  /**
   * The upper edge of this machine's acceptable loss, as a percentage.
   *
   * Display only — it is what lets the warning state the limit and the excess
   * in kilograms rather than just "out of range". The server's
   * `fn.evaluate_tolerance` remains the only thing that decides.
   */
  toleranceLimitPct: number
  /** The machine's name for the topbar, e.g. "Pickling". */
  machineLabel: string
}

export function JobCardScreen({
  config,
  machineId,
  shiftId,
  evaluateTolerance,
  reasonCodeFor,
  toleranceLimitPct,
  machineLabel,
}: JobCardScreenProps) {
  const { t } = useTranslation()
  const lots = useAvailableLots(config.inputLotType)
  const save = useSaveJobCard()

  const [lot, setLot] = useState<LotRow | null>(null)
  const [typed, setTyped] = useState('')
  const [pending, setPending] = useState(0)

  // The single keypad field. The config declares which one it is; §8 permits
  // exactly one, enforced at config load.
  const keypadField = useMemo(
    () => config.enteredFields.find((f) => (f.control ?? 'keypad') === 'keypad'),
    [config]
  )

  const outKg = typed === '' ? null : Number(typed)
  const inKg = lot === null ? null : Number(lot.weight_kg)

  // Live derivation through the engine, from the config. Display only — the
  // server recomputes every one of these on save.
  const derived = useMemo(
    () =>
      deriveFields({
        config,
        values: {
          input_kg: inKg,
          weight_out_kg: outKg === null || Number.isNaN(outKg) ? null : outKg,
        },
      }),
    [config, inKg, outKg]
  )

  const lossKg = derived['scale_loss_kg'] ?? null
  const lossPct = derived['loss_pct'] ?? null

  const status = lossPct === null ? null : lossPct < 0 ? 'danger' : evaluateTolerance(lossPct)

  // How far over the limit this reading is, in kilograms — the figure the
  // design puts in the warning, because "2.9% against a 2.0% limit" means
  // nothing to a hand holding a scale ticket and "77 kg over" does.
  //
  // null unless the loss is ACTUALLY above the limit. A `warn` can also mean
  // the loss is suspiciously LOW, and rendering "0 kg over" or, worse, a
  // negative excess would state a fact the system never determined.
  const excessKg =
    lossPct === null || inKg === null || lossPct <= toleranceLimitPct
      ? null
      : Math.round(((lossPct - toleranceLimitPct) / 100) * inKg)

  // ---------------------------------------------------------------------------
  // A NEGATIVE LOSS IS NOT "LOSS HIGHER THAN USUAL"
  // ---------------------------------------------------------------------------
  //
  // `evaluateTolerance` is bypassed for lossPct < 0 and the status forced to
  // danger, which is right — output cannot exceed input. But the two dangers
  // are different FACTS and must not share a sentence.
  //
  // Typing 5,640 against a 2,480 kg coil rendered "the loss is higher than
  // usual" for a loss of MINUS 127%. The system never determined that the loss
  // was high; it determined the equation was impossible. Telling an operator
  // the first thing sends them looking for rust that is not there.
  const impossible = lossPct !== null && lossPct < 0

  const verdictLabel = impossible
    ? t('tolerance.negativeTitle')
    : status === 'ok'
      ? t('tolerance.ok')
      : t('tolerance.overTitle')

  const verdictDetail = impossible
    ? inKg === null || outKg === null
      ? undefined
      : t('tolerance.negativeDetail', {
          input: inKg.toLocaleString('en-US'),
          output: outKg.toLocaleString('en-US'),
          excess: Math.round(outKg - inKg).toLocaleString('en-US'),
        })
    : status === 'ok'
      ? t('tolerance.okDetail', { limit: toleranceLimitPct })
      : excessKg === null
        ? undefined
        : t('tolerance.overDetail', {
            limit: toleranceLimitPct,
            actual: lossPct?.toFixed(1),
            excess: excessKg.toLocaleString('en-US'),
          })

  const verdictConsequence = impossible
    ? t('tolerance.negativeConsequence')
    : t('tolerance.overConsequence')

  async function onSave(): Promise<void> {
    if (lot === null || outKg === null || Number.isNaN(outKg)) return
    // The view types these nullable; a row that reached the picker always has
    // them. Guarded rather than asserted so a null surfaces as a message
    // instead of as a request with "null" in the path.
    const plantId = lot.plant_id
    const lotId = lot.lot_id
    if (plantId === null || lotId === null) {
      toast.error(t('common.error'))
      return
    }
    try {
      // Out of tolerance NEVER blocks saving (§8). It attaches a reason code and
      // routes to the approval queue.
      const reasonCode =
        status === 'warn' || status === 'danger' ? reasonCodeFor(status) : undefined

      const result = await save.mutateAsync({
        clientUuid: crypto.randomUUID(),
        plantId: plantId,
        machineId,
        shiftId,
        workerId: '',
        shiftDate: '',
        processType: 'pickling',
        inputLotId: lotId,
        inputKg: Number(lot.weight_kg),
        outputKg: outKg,
        ...(reasonCode !== undefined && { reasonCode }),
      })
      setPending(result.pending)
      toast.success(t('operator.saved'))
      setLot(null)
      setTyped('')
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  return (
    <ViewportGuard
      labels={{ title: t('operator.unsupportedTitle'), body: t('operator.unsupportedBody') }}
    >
      <div
        data-density="operator"
        className="flex h-dvh flex-col overflow-hidden bg-bg text-ink select-none"
      >
        <FloorTopbar
          machine={machineLabel}
          lot={lot?.lot_code ?? null}
          status={
            <SyncIndicator
              variant="pill"
              status={pending > 0 ? 'pending' : 'synced'}
              label={pending > 0 ? t('sync.pending') : t('sync.synced')}
              pendingCount={pending}
            />
          }
        />

        {lot === null ? (
          <LotPicker
            lots={lots.data ?? []}
            isLoading={lots.isLoading}
            isError={lots.isError}
            errorMessage={lots.error instanceof Error ? lots.error.message : ''}
            onPick={setLot}
            onRetry={() => void lots.refetch()}
          />
        ) : (
          // Two columns, not one stack. A wall tablet is landscape, and the
          // design puts the CONSEQUENCE on the left and the ENTRY on the right
          // so the operator's hand never covers the number it is changing.
          // §8: "the operator sees the consequence of their entry before
          // committing it" — which only holds if the hand is not on top of it.
          <main className="flex min-h-0 flex-1 gap-7 px-8 py-5">
            <section className="flex min-h-0 flex-1 flex-col gap-3.5">
              <h1 className="text-h2 font-semibold">{t('operator.calcTitle')}</h1>

              {/* Every row here is derived except the one the operator is
                  typing, which is tinted so it is obvious which is which. */}
              <dl className="rounded-(--radius-card) border-(length:--rule) border-border bg-surface px-5 py-1">
                <CalcRow label={t('operator.calcIn')} value={inKg} unit={t('common.kg')} />
                <CalcRow
                  label={t('operator.calcOut')}
                  value={outKg === null || Number.isNaN(outKg) ? null : outKg}
                  unit={t('common.kg')}
                  emphasis
                />
                <CalcRow label={t('operator.scrap')} value={0} unit={t('common.kg')} />
                <CalcRow
                  label={t('operator.calcLoss')}
                  value={lossKg === null ? null : Math.round(lossKg)}
                  unit={t('common.kg')}
                  // Spread, not `prop={undefined}`: exactOptionalPropertyTypes
                  // treats "present and undefined" as different from "absent".
                  {...(lossPct !== null && { suffix: `· ${lossPct.toFixed(1)}%` })}
                  {...(status !== null && status !== 'ok' && { tone: 'warn' as const })}
                  last
                />
              </dl>

              {/* Inline, never a modal (§8). The card form states the limit,
                  the excess in kg, and what happens next. */}
              {status !== null && (
                <ToleranceBadge
                  variant="card"
                  status={status}
                  label={verdictLabel}
                  {...(verdictDetail !== undefined && { detail: verdictDetail })}
                  {...(status !== 'ok' && { consequence: verdictConsequence })}
                />
              )}
            </section>

            <section className="flex w-100 shrink-0 flex-col gap-3">
              <h2 className="text-h2 font-semibold">{t('operator.entryPrompt')}</h2>

              <WeightDisplay
                value={outKg === null || Number.isNaN(outKg) ? null : outKg}
                unit={t('common.kg')}
                precision={0}
                tone={
                  status === null
                    ? 'neutral'
                    : status === 'ok'
                      ? 'ok'
                      : status === 'warn'
                        ? 'warn'
                        : 'danger'
                }
                className="shrink-0"
              />

              <NumericKeypad
                value={typed}
                onChange={setTyped}
                maxDecimals={keypadField?.precision ?? 3}
                labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
              />

              <button
                type="button"
                data-slot="button"
                // `consequence` when saving routes this to a supervisor: the
                // heavier commitment gets the bigger target (§8 Touch targets).
                data-primary-action={status === 'ok' || status === null ? 'true' : 'consequence'}
                disabled={outKg === null || Number.isNaN(outKg) || save.isPending}
                onClick={() => void onSave()}
                className="mt-auto rounded-(--radius-control) bg-primary text-primary-fg disabled:opacity-50"
              >
                {t('operator.save')}
              </button>
            </section>
          </main>
        )}
      </div>
    </ViewportGuard>
  )
}

/**
 * The lot picker.
 *
 * EMPTY AND BROKEN ARE DIFFERENT SCREENS. An operator reading "no lots" takes it
 * as a fact about the plant — there is no steel at my machine — and acts on it,
 * usually by walking to the supervisor to report steel that is physically
 * present. A failed query must therefore say it failed, and offer a retry.
 */
function LotPicker({
  lots,
  isLoading,
  isError,
  errorMessage,
  onPick,
  onRetry,
}: {
  lots: LotRow[]
  isLoading: boolean
  isError: boolean
  errorMessage: string
  onPick: (lot: LotRow) => void
  onRetry: () => void
}) {
  const { t } = useTranslation()

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <p className="text-(length:--text-h2) text-ink-2">{t('common.loading')}</p>
      </div>
    )
  }

  if (isError) {
    return (
      <div
        role="alert"
        className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center"
      >
        <p className="text-(length:--text-h1) font-semibold text-danger">
          {t('operator.lotsUnavailable')}
        </p>
        {/* Says the list could not be loaded -- NOT that there is no steel. */}
        <p className="max-w-md text-(length:--text-body) text-ink-2">
          {t('operator.lotsUnavailableBody')}
        </p>
        {errorMessage !== '' && (
          <p dir="ltr" className="text-(length:--text-caption) text-ink-3">
            {errorMessage}
          </p>
        )}
        <button
          type="button"
          data-slot="button"
          onClick={onRetry}
          className="min-h-(--size-touch-operator) rounded-(--radius-control) border border-border bg-surface px-6 text-(length:--text-h2)"
        >
          {t('common.retry')}
        </button>
      </div>
    )
  }

  if (lots.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-(length:--text-h2) font-semibold">{t('operator.noLots')}</p>
        <p className="text-(length:--text-body) text-ink-2">{t('operator.noLotsBody')}</p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-5 py-4">
      <p className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
        {t('operator.chooseLot')}
      </p>
      {lots.map((l) => (
        <button
          key={l.lot_id}
          type="button"
          data-slot="button"
          onClick={() => {
            onPick(l)
          }}
          className="flex min-h-(--size-touch-operator) items-center justify-between rounded-(--radius-control) border border-border bg-surface px-4 text-start"
        >
          <span data-numeric dir="ltr" className="text-(length:--text-h2) font-semibold">
            {l.lot_code}
          </span>
          <span data-numeric className="text-(length:--text-body) text-ink-2">
            {Number(l.weight_kg).toLocaleString('en-US')} kg
          </span>
        </button>
      ))}
    </div>
  )
}
