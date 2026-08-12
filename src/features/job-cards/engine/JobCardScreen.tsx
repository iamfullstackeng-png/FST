import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { deriveFields } from '@/features/job-cards/engine/derive'
import type { JobCardConfig } from '@/features/job-cards/engine/types'
import { useAvailableLots, type LotRow } from '@/features/job-cards/hooks/use-available-lots'
import { useSaveJobCard } from '@/features/job-cards/hooks/use-save-job-card'
import { supabase } from '@/shared/lib/supabase'
import { cn } from '@/shared/lib/utils'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'
import { SyncIndicator } from '@/shared/ui/sync-indicator'
import { FloorTopbar } from '@/shared/ui/topbar'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'
import { ViewportGuard } from '@/shared/ui/viewport-guard'
import { WeightDisplay } from '@/shared/ui/weight-display'

/**
 * The master-data facts a job card reads rather than asks for.
 *
 * These are M06 columns. A wrong value here unbalances every card downstream,
 * which is exactly why they are looked up and not typed.
 */
const SKU_SOURCED = new Set(['kg_per_m', 'cut_length_m', 'strip_width_mm'])

interface SkuRow {
  id: string
  code: string
  strip_width_mm: number | null
  kg_per_m: number | null
  cut_length_m: number | null
}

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

  // The product being made. Needed by any config with a `select` field
  // (slitting picks it) and by any config reading kg/m or cut length from
  // master data (the pipe mill, where the lot already carries its sku_id).
  const [skus, setSkus] = useState<SkuRow[]>([])
  const [picked, setPicked] = useState<string | null>(null)

  // DERIVED, not synced. A lot that already knows its product (a strip
  // allocated at slitting) supplies it, and an explicit pick overrides that.
  //
  // The obvious version — an effect that calls setSkuId when the lot arrives —
  // is what the react-hooks/set-state-in-effect rule refuses, and rightly: this
  // screen has live queries under it, and the last time state was written from
  // an effect here the result was "Maximum update depth exceeded" and a dead
  // tablet. Deriving cannot loop because it never schedules a render.
  const skuId = picked ?? lot?.sku_id ?? null
  const sku = useMemo(() => skus.find((s) => s.id === skuId) ?? null, [skus, skuId])

  const needsSku = useMemo(
    () =>
      config.enteredFields.some(
        (f) => (f.control ?? 'keypad') === 'select' || SKU_SOURCED.has(f.key)
      ),
    [config]
  )

  useEffect(() => {
    if (!needsSku) return
    let cancelled = false
    void supabase
      .from('pipe_sku')
      .select('id, code, strip_width_mm, kg_per_m, cut_length_m')
      .eq('is_current', true)
      .order('code')
      .then(({ data, error }) => {
        if (cancelled || error !== null) return
        setSkus(data ?? [])
      })
    return () => {
      cancelled = true
    }
  }, [needsSku])

  // The single keypad field. The config declares which one it is; §8 permits
  // exactly one, enforced at config load.
  // OPERATOR-supplied, not merely keypad-controlled. `control` defaults to
  // 'keypad', and a `from: 'lot'` field never declares one — so this used to
  // match `input_kg`, the read-only weight carried over from the last machine,
  // and call it "the number being typed".
  //
  // Harmless while every config's first operator field was also a weight in
  // kilograms. It broke the moment one was not: at the HR cutter the keypad
  // carries MILLIMETRES, the screen read the unit off input_kg, labelled the
  // display "kg", and dropped the cut width on its way to the database — so the
  // server's width ratio came out 1.0 and handed back an output identical to the
  // input. A card that balanced perfectly having recorded no work at all.
  const keypadField = useMemo(
    () =>
      config.enteredFields.find(
        (f) => (f.from ?? 'operator') === 'operator' && (f.control ?? 'keypad') === 'keypad'
      ),
    [config]
  )

  const selectField = useMemo(
    () => config.enteredFields.find((f) => (f.control ?? 'keypad') === 'select'),
    [config]
  )

  const outKg = typed === '' ? null : Number(typed)
  const inKg = lot === null ? null : Number(lot.weight_kg)

  // ---------------------------------------------------------------------------
  // WHERE A NON-TYPED VALUE COMES FROM
  // ---------------------------------------------------------------------------
  //
  // A field with `from: 'lot'` is a fact about the steel in front of the
  // operator, not a question they are asked. Two sources supply them:
  //
  //   the LOT   what was weighed and measured on arrival at this machine
  //   the SKU   master data for the product being made (M06) — strip width,
  //             kg per metre, cut length
  //
  // The SKU ones matter most at the pipe mill, where the output WEIGHT is
  // computed from a piece COUNT. If an operator retyped kg/m there they could
  // mistype it, and every downstream weight would inherit the error in silence.
  //
  // Config field keys are deliberately the same names as the columns, so this
  // table is short and a new field usually needs no entry at all.
  const derivation = useMemo(() => {
    const LOT_ALIAS: Record<string, keyof LotRow> = {
      input_kg: 'weight_kg',
      input_width_mm: 'width_mm',
      input_thickness_mm: 'thickness_mm',
    }
    const values: Record<string, number | null> = {}

    for (const f of config.enteredFields) {
      if ((f.from ?? 'operator') === 'lot') {
        const column = LOT_ALIAS[f.key] ?? (f.key as keyof LotRow)
        const fromLot = lot === null ? null : lot[column]
        const fromSku = sku === null ? null : (sku as unknown as Record<string, unknown>)[f.key]
        const raw = fromLot ?? fromSku
        values[f.key] = raw === null || raw === undefined ? null : Number(raw)
        continue
      }
      if ((f.control ?? 'keypad') === 'select') {
        // A selection is not a number. What the engine consumes is the FROZEN
        // value on the selected row — stripWidth reads it straight from `values`
        // rather than recomputing, because SYSTEM_DESIGN §4 freezes it so a later
        // formula correction cannot restate what a card was produced against.
        values[f.key] = sku === null ? null : Number(sku.strip_width_mm)
        continue
      }
      values[f.key] = outKg === null || Number.isNaN(outKg) ? null : outKg
    }

    return deriveFields({ config, values })
  }, [config, lot, sku, outKg])

  const derived = derivation.values
  // What the operator typed that the arithmetic cannot use. Shown to them, not
  // swallowed: a screen that answers a mistyped width with a silent em dash
  // leaves someone staring at a keypad wondering which key is broken.
  const problem = derivation.problems[0] ?? null

  // The scrap-side field, whatever THIS config calls it. Reading
  // `scale_loss_kg` by name worked for pickling and returned undefined for the
  // cutter (trim_kg) and the mill (reject_kg) — an em dash on the one number the
  // screen exists to show, with nothing to indicate anything was wrong.
  const scrapKey = useMemo(
    () => config.derivedFields.find((f) => f.side === 'scrap')?.key,
    [config]
  )
  const pctKey = useMemo(
    () => config.derivedFields.find((f) => f.unit === 'percent')?.key,
    [config]
  )

  // ---------------------------------------------------------------------------
  // WHAT COMES OUT OF THIS CARD
  // ---------------------------------------------------------------------------
  //
  // Not "the number the operator typed". At pickling the typed number IS the
  // output weight; at slitting it is a COUNT of strips and each strip's weight
  // is derived; at the mill it is a count of PIPES and the weight comes from
  // calc.millOutput. Reading the output side off the config is what lets one
  // screen serve all three without knowing which it is rendering.
  const outputKey = useMemo(
    () =>
      config.derivedFields.find((f) => f.side === 'output')?.key ??
      config.enteredFields.find((f) => f.side === 'output')?.key,
    [config]
  )

  const outputWeightEach = useMemo(() => {
    if (outputKey === undefined) return null
    const fromDerived = derived[outputKey]
    if (fromDerived !== undefined && fromDerived !== null) return fromDerived
    // The output side IS the keypad field (pickling, rolling): the operator
    // types the weight out. Not so where the keypad carries a width -- there the
    // weight is derived above, and falling back to the typed number would put a
    // millimetre figure on the kilogram side of the balance.
    if (keypadField?.unit === 'mm') return null
    return outKg === null || Number.isNaN(outKg) ? null : outKg
  }, [outputKey, derived, outKg, keypadField])

  // How many lots this card mints. `cardinalityCountField` names the entered
  // field carrying the count — the operator types "14", not fourteen weights.
  const outputCount = useMemo(() => {
    if (config.outputCardinality === 'one') return 1
    const typedCount = outKg === null || Number.isNaN(outKg) ? null : Math.trunc(outKg)
    return typedCount !== null && typedCount > 0 ? typedCount : null
  }, [config, outKg])

  const outputs = useMemo(() => {
    if (outputWeightEach === null || outputCount === null) return []
    // WHERE THE CHILD'S WIDTH COMES FROM.
    //
    // It has to reach the database, because fn.derive_outputs computes the
    // output weight of a width operation from child-width over parent-width. A
    // child created without one inherits the parent's, the ratio comes out 1.0,
    // and the server hands back an output equal to the input -- a card that
    // balances perfectly while having recorded no work at all.
    //
    // Two sources, both config-driven: a keypad field measured in MILLIMETRES is
    // the width being cut to (the HR cutter), and a selected SKU carries the
    // strip width it requires (slitting).
    const typedWidth =
      keypadField?.unit === 'mm' && outKg !== null && !Number.isNaN(outKg) ? outKg : null
    const width = typedWidth ?? sku?.strip_width_mm
    const pieces =
      config.processType === 'pipe_mill' && outKg !== null ? Math.trunc(outKg) : undefined
    return Array.from({ length: outputCount }, () => ({
      weight_kg: Number(outputWeightEach.toFixed(3)),
      // From the config, not from the database's lookup. See the note on
      // SaveJobCardInput.outputs.
      lot_type: config.outputLotType,
      ...(width != null && { width_mm: Number(width) }),
      ...(pieces !== undefined && { piece_count: pieces }),
      ...(skuId !== null && { sku_id: skuId }),
    }))
  }, [outputWeightEach, outputCount, sku, skuId, config, outKg, keypadField])

  const lossKg = scrapKey === undefined ? null : (derived[scrapKey] ?? null)
  const lossPct = pctKey === undefined ? null : (derived[pctKey] ?? null)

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
    if (lot === null || outputs.length === 0) return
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
        processType: config.processType,
        inputLotId: lotId,
        inputKg: Number(lot.weight_kg),
        outputs,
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
                  value={outputWeightEach}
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

              {/* A value the arithmetic cannot use. Shown INSTEAD of the
                  verdict, because there is no verdict to give — and shown at
                  all, because this replaced a crash. §8's rule holds: inline,
                  never a modal, and it does not stop them typing. */}
              {problem !== null && (
                <ToleranceBadge
                  variant="card"
                  status="warn"
                  label={t('operator.cannotCompute')}
                  detail={problem.message}
                  consequence={t('operator.cannotComputeHelp')}
                />
              )}

              {/* Inline, never a modal (§8). The card form states the limit,
                  the excess in kg, and what happens next. */}
              {problem === null && status !== null && (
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
              {/* The product, when the config asks for one. A SELECT, never a
                  keypad: §8 principle 1 counts typed NUMBERS, and slitting
                  legitimately needs a SKU as well as a strip count. Rendered
                  before the entry field because the strip width it carries is
                  what the count is multiplied against — choosing it after
                  typing would silently restate the number already on screen. */}
              {selectField !== undefined && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-label font-semibold text-ink-2">
                    {t(selectField.labelKey)}
                  </span>
                  <select
                    data-slot="select-trigger"
                    value={skuId ?? ''}
                    onChange={(e) => {
                      setPicked(e.target.value === '' ? null : e.target.value)
                    }}
                    dir="ltr"
                    className="min-h-16 rounded-(--radius-control) border-2 border-border bg-surface px-3 font-mono text-h2"
                  >
                    <option value="">—</option>
                    {skus.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code}
                        {s.strip_width_mm === null ? '' : ` · ${String(s.strip_width_mm)} mm`}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <h2 className="text-h2 font-semibold">{t('operator.entryPrompt')}</h2>

              <WeightDisplay
                value={outKg === null || Number.isNaN(outKg) ? null : outKg}
                unit={keypadField?.unit === 'mm' ? t('common.mm') : t('common.kg')}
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
                disabled={outputs.length === 0 || save.isPending}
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
