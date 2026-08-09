import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { deriveFields } from '@/features/job-cards/engine/derive'
import type { JobCardConfig } from '@/features/job-cards/engine/types'
import { useAvailableLots, type LotRow } from '@/features/job-cards/hooks/use-available-lots'
import { useSaveJobCard } from '@/features/job-cards/hooks/use-save-job-card'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'
import { SyncIndicator } from '@/shared/ui/sync-indicator'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'
import { ViewportGuard } from '@/shared/ui/viewport-guard'
import { WeightDisplay } from '@/shared/ui/weight-display'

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
}

export function JobCardScreen({
  config,
  machineId,
  shiftId,
  evaluateTolerance,
  reasonCodeFor,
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

  const verdictLabel =
    status === 'ok'
      ? t('tolerance.ok')
      : status === 'warn'
        ? t('tolerance.warn')
        : t('tolerance.danger')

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
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface px-4">
          <SyncIndicator
            status={pending > 0 ? 'pending' : 'synced'}
            label={pending > 0 ? t('sync.pending') : t('sync.synced')}
            pendingCount={pending}
          />
          <span className="text-(length:--text-body) font-medium text-ink-2">
            {t('operator.process')}
          </span>
        </header>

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
          <>
            <main className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
              <div className="shrink-0">
                <p data-numeric className="text-(length:--text-h2) font-semibold" dir="ltr">
                  {lot.lot_code}
                </p>
                <p className="text-(length:--text-body) text-ink-2">
                  {t('operator.weightIn')}{' '}
                  <span data-numeric>{Number(lot.weight_kg).toLocaleString('en-US')}</span>{' '}
                  {t('common.kg')} ·{' '}
                  <span data-numeric>{Number(lot.width_mm).toLocaleString('en-US')}</span>{' '}
                  {t('common.mm')}
                </p>
              </div>

              <WeightDisplay
                value={outKg === null || Number.isNaN(outKg) ? null : outKg}
                unit={t('common.kg')}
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

              {/* The live derived readout. Em dash until computable, never 0. */}
              <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
                <span className="text-(length:--text-body) text-ink-2">
                  {t('operator.loss')}{' '}
                  <span data-numeric className="font-medium text-ink">
                    {lossKg === null ? '—' : Math.round(lossKg).toLocaleString('en-US')}
                  </span>{' '}
                  {t('common.kg')}
                  {lossPct !== null && (
                    <>
                      {' · '}
                      <span data-numeric className="font-medium text-ink">
                        {lossPct.toFixed(2)}%
                      </span>
                    </>
                  )}
                </span>
                {status !== null && <ToleranceBadge status={status} label={verdictLabel} />}
              </div>

              <div className="flex min-h-0 flex-1 items-center justify-center">
                <NumericKeypad
                  value={typed}
                  onChange={setTyped}
                  maxDecimals={keypadField?.precision ?? 3}
                  labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
                  className="w-full max-w-sm"
                />
              </div>
            </main>

            <footer className="shrink-0 px-5 pb-5">
              <button
                type="button"
                data-slot="button"
                data-primary-action="true"
                disabled={outKg === null || Number.isNaN(outKg) || save.isPending}
                onClick={() => void onSave()}
                className="min-h-(--size-touch-operator-primary) w-full rounded-(--radius-control) bg-primary text-(length:--text-h1) font-semibold text-primary-fg disabled:opacity-50"
              >
                {t('operator.save')}
              </button>
            </footer>
          </>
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
