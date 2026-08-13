import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { deriveFields } from '@/features/job-cards/engine/derive'
import type { JobCardConfig, ProcessType } from '@/features/job-cards/engine/types'
import { useAvailableLots, type LotRow } from '@/features/job-cards/hooks/use-available-lots'
import { useSaveJobCard } from '@/features/job-cards/hooks/use-save-job-card'
import { calc } from '@/shared/calc'
import { supabase } from '@/shared/lib/supabase'
import { cn } from '@/shared/lib/utils'
import { LanguageToggle } from '@/shared/ui/language-toggle'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'
import { BackButton, StageStepper } from '@/shared/ui/stage-nav'
import { SyncIndicator } from '@/shared/ui/sync-indicator'
import { FloorTopbar } from '@/shared/ui/topbar'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'
import { ViewportGuard } from '@/shared/ui/viewport-guard'
import { WeightDisplay } from '@/shared/ui/weight-display'

/** process_type is snake_case; both URL families use the kebab-case slug. */
const PROCESS_SLUG: Record<ProcessType, string> = {
  receipt: 'goods-in',
  hr_cutter: 'hr-cutter',
  pickling: 'pickling',
  rolling: 'rolling',
  slitting: 'slitting',
  pipe_mill: 'pipe-mill',
}

/**
 * One size being cut on a mixed slitting card: which pipe, and how many strips.
 *
 * `count` stays a STRING while it is being typed, for the same reason every
 * other entry field does — "" and 0 are different facts, and parsing early
 * turns a half-typed number into a committed one.
 */
interface SizeRow {
  /** Knife spacing in mm, as typed. */
  widthMm: string
  count: string
}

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
  // Scoped to THIS stage, not just the lot type. See the note in the hook:
  // without it, four screens showed the same four coils and steel could skip
  // three machines without anything objecting.
  const lots = useAvailableLots(config.inputLotType, config.processType)
  const save = useSaveJobCard()

  const [lot, setLot] = useState<LotRow | null>(null)
  const [pending, setPending] = useState(0)

  // ---------------------------------------------------------------------------
  // MIXED SLITTING — several pipe sizes off one coil, in one pass
  // ---------------------------------------------------------------------------
  //
  // The config used to carry ONE `sku_id` and one `strip_count`, so a card could
  // only ever say "N strips, all the same width". That is not what the machine
  // does: a 1250 mm coil is set up with several knife spacings at once and comes
  // off as, say, six strips for 2" pipe and four for 1", in the same pass. There
  // was no way to record it, and an operator faced with that either filed a card
  // that was wrong or filed nothing.
  //
  // Nothing in the DATABASE had to change. fn.split_lot (0023) already reads
  // `width_mm` and `sku_id` off each element of the outputs array and mints a
  // child lot per element, and submit_job_card validates each element on its
  // own. The single-SKU limit was purely this screen's.
  //
  // The balance still resolves with exactly one unknown, which is what
  // define-config requires:
  //
  //     output = Σ (count_i × strip_weight_i)     each from calc.widthSplit
  //     trim   = input − output                   still the one residual
  //
  // Committed rows, oldest first. The row currently under the keypad is NOT in
  // here — it is appended at read time, so an operator who types a count and
  // presses Save without pressing "Add" still gets what they typed.
  const [rows, setRows] = useState<SizeRow[]>([])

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

  // ---------------------------------------------------------------------------
  // THE KEYPAD FIELD IS THE ONE THE OPERATOR TYPES — NOT THE FIRST ONE
  // ---------------------------------------------------------------------------
  //
  // `control` defaults to 'keypad', and a `from: 'lot'` field does not override
  // it because the config type says control is "ignored when from === 'lot'".
  // So this matched the FIRST entered field regardless of who supplies it, and
  // on slitting that is `input_kg` — read off the coil, never typed.
  //
  // Two consequences, both live on the floor before this was found:
  //
  //   The keypad took `input_kg.precision` = 3, so a count of STRIPS accepted
  //   three decimal places. "12.500 strips" was a thing an operator could enter.
  //
  //   The entry prompt and the unit beside the figure were read off it too, so
  //   the screen said "Enter the output weight — from the scale" and stamped
  //   "kg" next to a strip count.
  //
  // A lot-sourced field is a fact about the steel, not a question. Excluded.
  //
  // A stage may declare TWO (define-config caps it there). Rolling weighs the
  // coil and reads the gauge; slitting states a width and a count. They share
  // one keypad and one is active at a time, which is what §8 principle 1 is
  // actually about — a wall tablet must not become a grid of boxes.
  const keypadFields = useMemo(
    () =>
      config.enteredFields.filter(
        (f) => (f.from ?? 'operator') === 'operator' && (f.control ?? 'keypad') === 'keypad'
      ),
    [config]
  )

  /** Which of them the keypad is driving. Defaults to the first. */
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const keypadField = keypadFields.find((f) => f.key === activeKey) ?? keypadFields[0]

  /** Values for every keypad field, keyed. `typed` is the active one's. */
  const [entries, setEntries] = useState<Record<string, string>>({})
  const valueOf = (key: string | undefined): string =>
    key === undefined ? '' : (entries[key] ?? '')
  const typed = valueOf(keypadField?.key)
  const setTyped = (next: string): void => {
    if (keypadField === undefined) return
    setEntries((e) => ({ ...e, [keypadField.key]: next }))
  }

  const selectField = useMemo(
    () => config.enteredFields.find((f) => (f.control ?? 'keypad') === 'select'),
    [config]
  )

  const outKg = typed === '' ? null : Number(typed)
  const inKg = lot === null ? null : Number(lot.weight_kg)

  /** A card that fans out to many children may mix sizes. Only slitting does. */
  const mixed = config.outputCardinality === 'many'

  const inWidthMm = lot?.width_mm == null ? null : Number(lot.width_mm)

  /** Committed rows plus whatever is under the keypad right now. */
  const allRows = useMemo((): SizeRow[] => {
    if (!mixed) return []
    const liveWidth = entries['strip_width_mm'] ?? ''
    const liveCount = entries['strip_count'] ?? ''
    const live: SizeRow[] =
      liveWidth !== '' && liveCount !== '' ? [{ widthMm: liveWidth, count: liveCount }] : []
    return [...rows, ...live]
  }, [mixed, rows, entries])

  /**
   * Per-size strip width and weight, and the totals the balance is judged on.
   *
   * calc.widthSplit THROWS rather than returning null when the geometry is
   * impossible — a strip wider than the coil it is cut from, most obviously.
   * That is right for a formula and wrong for a live readout, so it is caught
   * per row: one bad row shows an em dash and names itself, and the rest of the
   * card keeps computing. Letting it escape would blank the whole screen mid
   * entry, which is the "empty and broken look the same" failure again.
   */
  const sizes = useMemo(() => {
    const items = allRows.map((r) => {
      const parsedWidth = r.widthMm === '' ? Number.NaN : Number(r.widthMm)
      const width = Number.isNaN(parsedWidth) || parsedWidth <= 0 ? null : parsedWidth
      const parsed = r.count === '' ? Number.NaN : Math.trunc(Number(r.count))
      const count = Number.isNaN(parsed) || parsed <= 0 ? null : parsed
      let each: number | null = null
      let problem: string | null = null
      try {
        each = calc.widthSplit(inKg, inWidthMm, width)
      } catch (e: unknown) {
        problem = e instanceof Error ? e.message : 'invalid'
      }
      return { width, count, each, problem }
    })

    const usable = items.filter((i) => i.count !== null && i.each !== null)
    const total = usable.reduce((sum, i) => sum + (i.count ?? 0) * (i.each ?? 0), 0)
    const strips = usable.reduce((sum, i) => sum + (i.count ?? 0), 0)

    // ITEM 5. The plan's total width, and what the coil has left for trim.
    //
    // Checked HERE as well as in fn.assert_slitting_plan, and the duplication is
    // deliberate: the server is the authority and refuses the save, but an
    // operator who only finds out at Save has already set the knives. The live
    // figure is what stops the plan being wrong in the first place.
    const widthUsed = items.reduce(
      (sum, i) => sum + (i.width ?? 0) * (i.count ?? 0),
      0
    )
    const overWidth = inWidthMm !== null && widthUsed > inWidthMm
    const sideTrimMm = inWidthMm === null ? null : inWidthMm - widthUsed

    return {
      items,
      // null, not 0, until at least one row is complete: an untouched card has
      // produced nothing, and "0 kg out" would read as a weighed nothing.
      total: usable.length === 0 ? null : total,
      strips,
      widthUsed,
      sideTrimMm,
      overWidth,
    }
  }, [allRows, inKg, inWidthMm])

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
    // Mixed card: one element per STRIP, carrying its own width and SKU, so
    // fn.split_lot mints a correctly-sized child lot for each. A card cutting
    // six 2" strips and four 1" strips sends ten elements of two shapes.
    if (mixed) {
      return sizes.items.flatMap((i) =>
        i.count === null || i.each === null
          ? []
          : Array.from({ length: i.count }, () => ({
              weight_kg: Number(i.each?.toFixed(3)),
              // The knife spacing, per strip. fn.split_lot mints a child lot at
              // this width and fn.derive_outputs recomputes the weight from it,
              // so the width is the fact that matters and the weight above is
              // only the live preview.
              ...(i.width !== null && { width_mm: i.width }),
            }))
      )
    }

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

    // ITEM 6. The mill's count. The operator types how many pipes came off; the
    // weight above is only the live preview, because fn.derive_outputs
    // recomputes it from this count and the SKU's FROZEN kg_per_m inside the
    // same trigger that asserts the balance.
    const pieces =
      config.processType === 'pipe_mill' && outKg !== null ? Math.trunc(outKg) : undefined

    // ITEM 4. The gauge reading after the pass, carried onto the output lot so
    // slitting and the mill read THIS thickness and not the coil's original.
    // fn.assert_rolling_thickness refuses a card where it did not go down
    // without a reason attached.
    const rolledThickness =
      config.processType === 'rolling' ? Number(entries['thickness_out_mm'] ?? '') : Number.NaN

    return Array.from({ length: outputCount }, () => ({
      weight_kg: Number(outputWeightEach.toFixed(3)),
      // From the config, not from the database's lookup. See the note on
      // SaveJobCardInput.outputs.
      lot_type: config.outputLotType,
      ...(width != null && { width_mm: Number(width) }),
      ...(pieces !== undefined && { piece_count: pieces }),
      ...(skuId !== null && { sku_id: skuId }),
      ...(!Number.isNaN(rolledThickness) &&
        rolledThickness > 0 && { thickness_mm: rolledThickness }),
    }))
  }, [
    mixed,
    sizes,
    outputWeightEach,
    outputCount,
    sku,
    skuId,
    config,
    outKg,
    entries,
    keypadField,
  ])

  // The output weight this card is claiming, whatever shape the card is.
  const outputKgTotal = mixed ? sizes.total : outKg === null || Number.isNaN(outKg) ? null : outKg

  // On a mixed card the residual is computed here rather than by `deriveFields`:
  // the engine's `sideSum` reads ONE value per field, and the output side of a
  // mixed card is a sum over rows that no single field holds. The identity is
  // unchanged — trim is still input minus output, still the one unknown.
  const lossKg = mixed
    ? inKg === null || sizes.total === null
      ? null
      : inKg - sizes.total
    : scrapKey === undefined
      ? null
      : (derived[scrapKey] ?? null)

  const lossPct = mixed
    ? lossKg === null || inKg === null || inKg === 0
      ? null
      : (lossKg / inKg) * 100
    : pctKey === undefined
      ? null
      : (derived[pctKey] ?? null)

  // ---------------------------------------------------------------------------
  // AN IMPOSSIBLE PLAN SUPPRESSES THE TOLERANCE VERDICT.
  // ---------------------------------------------------------------------------
  //
  // A plan wider than the coil makes every strip a larger share of it, so the
  // outputs sum past the input and the balance reports "the output is more than
  // what came in". That is arithmetically true and useless: the operator has not
  // mistyped a weight, they have mistyped a WIDTH, and telling them to check the
  // scale sends them to the wrong instrument.
  //
  // Measured on screen — a 12-strip plan on a 620 mm coil showed the impossible
  // balance panel AND the plan banner together, with the actionable one second.
  // The plan banner is the whole message; the verdict is a consequence of it.
  const status = sizes.overWidth
    ? null
    : lossPct === null
      ? null
      : lossPct < 0
        ? 'danger'
        : evaluateTolerance(lossPct)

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
    ? inKg === null || outputKgTotal === null
      ? undefined
      : t('tolerance.negativeDetail', {
          input: inKg.toLocaleString('en-US'),
          output: Math.round(outputKgTotal).toLocaleString('en-US'),
          excess: Math.round(outputKgTotal - inKg).toLocaleString('en-US'),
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
        // Stamped HERE, at the moment the operator pressed save — not when the
        // push happens, which may be hours later on a floor with dead spots.
        // That difference is the whole point of sending it.
        capturedAt: new Date().toISOString(),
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

      // The entry is durable on the device either way, so the card is always
      // cleared. What differs is what the operator is told: a server that
      // REFUSED the push is not "saved, syncing" — it is work that will never
      // land unless someone looks at it, and saying "Saved" to that is how a
      // shift's production quietly disappears.
      if (result.syncError !== null) {
        toast.error(t('operator.savedNotSynced'), { description: result.syncError })
      } else {
        toast.success(t('operator.saved'))
      }

      setLot(null)
      setTyped('')
      setRows([])
      setPicked(null)
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  /**
   * Refuses to navigate away from a part-entered card without a confirmation.
   *
   * This is the mitigation that makes the back button defensible against §8's
   * objection: leaving mid-card is now a decision the operator makes out loud,
   * not something a stray thumb does. Losing an entry silently is exactly how a
   * floor stops trusting a screen.
   */
  function confirmLeave(): boolean {
    const dirty = typed !== '' || rows.length > 0
    if (!dirty) return true
    return window.confirm(t('operator.leaveWarning'))
  }

  const slug = PROCESS_SLUG[config.processType]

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
          // The name if it has one, so the operator keeps seeing what they
          // picked; the code is still on the tag in their hand.
          lot={(lot?.nickname ?? lot?.lot_code) ?? null}
          leading={<BackButton tone="floor" guard={confirmLeave} fallback="/stock" />}
          trailing={
            <>
              <StageStepper variant="operator" currentSlug={slug} guard={confirmLeave} />
              <LanguageToggle />
            </>
          }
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
                  // On a mixed card this is the SUM over every size, so the
                  // operator watches the whole cut add up rather than one row.
                  value={
                    outputKgTotal === null
                      ? null
                      : mixed
                        ? Number(outputKgTotal.toFixed(1))
                        : outputKgTotal
                  }
                  unit={t('common.kg')}
                  {...(mixed && sizes.strips > 0 && { suffix: `· ${String(sizes.strips)} ${t('operator.stripsOf')}` })}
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

              {/* ITEM 5. ONE CONFIRMATION LINE, never a list of rows.

                  A 74 mm strip on a 1250 mm coil is sixteen outputs; a 33 mm
                  strip is thirty-seven. A row each turns the operator surface
                  into something that scrolls, and §8 is explicit that a wall
                  tablet which scrolls has failed. So the plan is summarised the
                  way an operator would say it aloud: how many, at which
                  spacings, what it weighs, what is left as trim.

                  The breakdown groups by width, so "8 × 94 mm, 4 × 120 mm"
                  stays two clauses however many strips that is. */}
              {mixed && <PlanSummary sizes={sizes} inWidthMm={inWidthMm} trimKg={lossKg} />}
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

              {/* ---------------------------------------------------------------
                  THE KEYPAD DOES NOT ALWAYS TAKE A WEIGHT
                  ---------------------------------------------------------------
                  This said "Enter the output weight — from the scale" and
                  stamped "kg" beside the figure on EVERY stage. At slitting the
                  operator is typing a COUNT of strips, and at the pipe mill a
                  count of pipes: the screen was telling them to weigh something
                  and then labelling their count as kilograms.

                  Both now come off the config's keypad field, which already
                  declares its own unit. Nothing here needs to know which stage
                  it is rendering — the same rule that keeps the rest of this
                  file stage-agnostic. */}
              <h2 className="text-h2 font-semibold">
                {keypadField === undefined || keypadField.unit === 'kg'
                  ? t('operator.entryPrompt')
                  : t('operator.countPrompt')}
              </h2>

              <WeightDisplay
                value={outKg === null || Number.isNaN(outKg) ? null : outKg}
                // Off the config's own unit, never off the stage. Both halves of
                // this were bugs: a strip COUNT stamped "kg", and the cutter's
                // millimetres stamped "kg" beside a width.
                unit={
                  keypadField?.unit === 'pieces'
                    ? t('common.pieces')
                    : keypadField?.unit === 'mm'
                      ? t('common.mm')
                      : t('common.kg')
                }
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

              {/* TWO NUMBERS, ONE KEYPAD.

                  Rolling weighs the coil and reads the gauge; slitting states a
                  width and a count. §8 principle 1 is about one number being
                  TYPED at a time, not about how many facts a card carries — so
                  the fields are chips and exactly one is live. A stage that has
                  not declared `multiEntry` never renders this row at all.

                  Each chip shows its own value, so the operator can see the one
                  they are not currently typing without switching to it. */}
              {keypadFields.length > 1 && (
                <div className="flex shrink-0 gap-2">
                  {keypadFields.map((f) => {
                    const active = f.key === keypadField?.key
                    const value = entries[f.key] ?? ''
                    return (
                      <button
                        key={f.key}
                        type="button"
                        data-slot="button"
                        aria-pressed={active}
                        onClick={() => {
                          setActiveKey(f.key)
                        }}
                        className={cn(
                          'min-h-14 flex-1 rounded-(--radius-control) border-2 px-2 text-body',
                          active
                            ? 'border-primary bg-surface font-semibold text-ink'
                            : 'border-border bg-bg text-ink-2'
                        )}
                      >
                        <span className="block text-caption">{t(f.labelKey)}</span>
                        <span data-numeric className="block font-semibold">
                          {value === '' ? '—' : value}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}

              <NumericKeypad
                value={typed}
                onChange={setTyped}
                maxDecimals={keypadField?.precision ?? 3}
                labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
              />

              {/* Commits the strip size under the keypad and clears both fields
                  for the next one. Secondary styling deliberately: §8 allows
                  exactly one accent action per screen and that is Save. */}
              {mixed && (
                <button
                  type="button"
                  data-slot="button"
                  disabled={
                    (entries['strip_width_mm'] ?? '') === '' || (entries['strip_count'] ?? '') === ''
                  }
                  onClick={() => {
                    const width = entries['strip_width_mm'] ?? ''
                    const count = entries['strip_count'] ?? ''
                    if (width === '' || count === '') return
                    setRows((r) => [...r, { widthMm: width, count }])
                    // Both cleared, and the keypad returns to the WIDTH — the
                    // field an operator types first when adding a size.
                    setEntries({})
                    setActiveKey('strip_width_mm')
                  }}
                  className="min-h-14 rounded-(--radius-control) border-2 border-border bg-surface text-body font-semibold text-ink disabled:opacity-40"
                >
                  + {t('operator.addStrip')}
                </button>
              )}

              <button
                type="button"
                data-slot="button"
                // `consequence` when saving routes this to a supervisor: the
                // heavier commitment gets the bigger target (§8 Touch targets).
                data-primary-action={status === 'ok' || status === null ? 'true' : 'consequence'}
                // An over-width plan is refused by fn.assert_slitting_plan, so
                // Save could only ever produce an error. Blocked here so the
                // operator fixes the width instead of discovering it at the
                // server — the one case where this screen prevents a save
                // rather than recording and routing it (§8), because there is
                // no reality to record: nobody cut those strips.
                disabled={outputs.length === 0 || save.isPending || sizes.overWidth}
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
          {/* THE NAME LEADS, when there is one.
              COIL-2026-0027 and COIL-2026-0227 differ by one digit in the
              middle of eleven characters, and this is the moment an operator
              chooses between them. A name the yard already uses is what the eye
              actually catches; the code stays underneath because it is still
              the identity, and it is what is printed on the tag. */}
          <span className="flex min-w-0 flex-col">
            {l.nickname != null && l.nickname !== '' && (
              <span className="truncate text-(length:--text-h2) font-semibold">{l.nickname}</span>
            )}
            <span
              data-numeric
              dir="ltr"
              className={cn(
                l.nickname != null && l.nickname !== ''
                  ? 'text-(length:--text-body) text-ink-2'
                  : 'text-(length:--text-h2) font-semibold'
              )}
            >
              {l.lot_code}
            </span>
          </span>
          <span data-numeric className="shrink-0 text-(length:--text-body) text-ink-2">
            {Number(l.weight_kg).toLocaleString('en-US')} kg
          </span>
        </button>
      ))}
    </div>
  )
}

/**
 * The slitting plan, as one sentence.
 *
 *   "12 strips · 8 × 94 mm, 4 × 120 mm · 2,180 kg · 50 kg trim"
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS NOT A LIST
 * ---------------------------------------------------------------------------
 *
 * A 74 mm strip on a 1250 mm coil is sixteen outputs; a 33 mm strip is
 * thirty-seven. Rendering a row each turns a wall tablet into something that
 * scrolls, and §8 principle 1 treats a scroll as a failed design — the operator
 * is wearing gloves and looking at this from three metres.
 *
 * It is also not how anyone thinks about it. An operator does not hold
 * thirty-seven strips in mind; they hold "eight at ninety-four and four at one
 * twenty", which is the setup they just dialled in. Grouping by width says the
 * plan back to them in the form they stated it.
 *
 * THE OVER-WIDTH WARNING IS LIVE, and duplicates a rule the server also
 * enforces. Deliberate: fn.assert_slitting_plan refuses the save and is the
 * authority, but an operator who only finds out at Save has already set the
 * knives and threaded the coil. This is what stops the plan being wrong.
 */
function PlanSummary({
  sizes,
  inWidthMm,
  trimKg,
}: {
  sizes: {
    items: { width: number | null; count: number | null; each: number | null }[]
    total: number | null
    strips: number
    widthUsed: number
    overWidth: boolean
  }
  inWidthMm: number | null
  /** The residual, computed once by the card. Not re-derived here. */
  trimKg: number | null
}) {
  const { t } = useTranslation()

  const grouped = new Map<number, number>()
  for (const item of sizes.items) {
    if (item.width === null || item.count === null) continue
    grouped.set(item.width, (grouped.get(item.width) ?? 0) + item.count)
  }
  const breakdown = [...grouped.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([width, count]) => `${String(count)} × ${String(width)} mm`)
    .join(', ')

  if (sizes.overWidth) {
    return (
      <div
        role="alert"
        className="rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface px-4 py-3"
      >
        <p className="text-h2 font-semibold text-danger">
          {t('operator.planTooWide', {
            used: sizes.widthUsed.toFixed(2),
            coil: inWidthMm === null ? '—' : inWidthMm.toFixed(2),
          })}
        </p>
      </div>
    )
  }

  if (grouped.size === 0) {
    return <p className="text-body text-ink-3">{t('operator.mixedHint')}</p>
  }

  return (
    <div className="rounded-(--radius-card) border-(length:--rule) border-border bg-surface px-4 py-3">
      <p data-numeric className="text-h2 font-semibold text-ink">
        {t('operator.planSummary', {
          strips: sizes.strips,
          breakdown,
          // Em dashes, never zeros. A plan whose weight has not resolved has not
          // produced nothing — it has produced nothing YET.
          kg: sizes.total === null ? '—' : Math.round(sizes.total).toLocaleString('en-US'),
          trim: trimKg === null ? '—' : Math.round(trimKg).toLocaleString('en-US'),
        })}
      </p>
    </div>
  )
}
