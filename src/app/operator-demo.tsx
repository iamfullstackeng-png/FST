import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { LanguageSwitcher } from '@/app/language-switcher'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'
import { SyncIndicator } from '@/shared/ui/sync-indicator'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'
import { ViewportGuard } from '@/shared/ui/viewport-guard'
import { WeightDisplay } from '@/shared/ui/weight-display'

/**
 * The operator screen shell — scaffold deliverable 6, at /operator/demo.
 *
 * SYSTEM_DESIGN §8 reference layout, exactly: 48px status bar, lot context,
 * 40px weight display, live derived readout, 64px keypad, 72px save.
 *
 * STATIC. Mock data, no persistence, no API, no outbox. Its entire job is to be
 * carried onto a factory floor and looked at in daylight before anything is
 * built on top of it. Every number below is fake except the arithmetic, which
 * is real.
 *
 * §8: "No back button, no menu, no navigation. Scan → enter → save → next."
 * There is deliberately nothing here to tap except the keypad and SAVE.
 */

// ---------------------------------------------------------------------------
// Mock scenarios
// ---------------------------------------------------------------------------
//
// The `normal` case reproduces §8's own worked example exactly: a 4,980 kg coil
// at 1180 mm, weighed out at 4,882 kg — "Loss 98 kg · 1.97%  ✓ Normal".

type RustCondition = 'light' | 'moderate' | 'heavy'

interface Scenario {
  weightInKg: number
  widthMm: number
  startingWeightOut: string
  rust: RustCondition
}

const SCENARIOS: Record<string, Scenario> = {
  // 1.97% loss on moderate rust -> inside the 1.5-2.5 band -> ok
  normal: { weightInKg: 4980, widthMm: 1180, startingWeightOut: '4882', rust: 'moderate' },
  // 0.30% -> below the band floor. A suspiciously LOW loss usually means
  // weight-out was copied from weight-in, which is why the low side flags.
  low: { weightInKg: 4980, widthMm: 1180, startingWeightOut: '4965', rust: 'moderate' },
  // 6.00% -> past the global 5% ceiling -> a supervisor must see it
  high: { weightInKg: 4980, widthMm: 1180, startingWeightOut: '4681', rust: 'moderate' },
}

// ---------------------------------------------------------------------------
// Tolerance — MOCK
// ---------------------------------------------------------------------------
//
// A local copy of the bands seeded in migration 0008, so the shell can show a
// live verdict with no network. It is NOT authoritative: `fn.evaluate_tolerance`
// in Postgres is, and it re-runs on every write.
//
// Kept deliberately small and obvious rather than shared with the real client,
// because a shared "helper" is how a mock quietly becomes the implementation.
const OK_BANDS: Record<RustCondition, [number, number]> = {
  light: [1.0, 1.5],
  moderate: [1.5, 2.5],
  heavy: [2.5, 4.0],
}
const APPROVAL_CEILING_PCT = 5.0

function mockTolerance(lossPct: number, rust: RustCondition): 'ok' | 'warn' | 'danger' {
  if (lossPct > APPROVAL_CEILING_PCT) return 'danger'
  const [min, max] = OK_BANDS[rust]
  return lossPct >= min && lossPct <= max ? 'ok' : 'warn'
}

/**
 * Reads ?case= and remounts the screen when it changes.
 *
 * The key is what resets the typed weight and the rust selection. Doing that in
 * an effect would mean setting state synchronously during render -- a cascading
 * render, and one that would also stamp on the operator's own edits.
 */
export function OperatorDemo() {
  const [params] = useSearchParams()
  const scenarioKey = params.get('case') ?? 'normal'
  return (
    <OperatorScreen key={scenarioKey} scenario={SCENARIOS[scenarioKey] ?? SCENARIOS['normal']!} />
  )
}

function OperatorScreen({ scenario }: { scenario: Scenario }) {
  const { t, i18n } = useTranslation()

  const [weightOut, setWeightOut] = useState(scenario.startingWeightOut)
  const [rust, setRust] = useState<RustCondition>(scenario.rust)
  const [devOpen, setDevOpen] = useState(false)

  // §8 principle 4: shop-floor screens are Urdu-first. Switched once on entry
  // rather than forced on every render, so the dev panel's toggle still works.
  const switched = useRef(false)
  useEffect(() => {
    if (switched.current) return
    switched.current = true
    if (i18n.language !== 'ur') void i18n.changeLanguage('ur')
  }, [i18n])

  // -------------------------------------------------------------------------
  // The live derivation
  // -------------------------------------------------------------------------
  //
  // §8: "The derived loss updates as they type. This is the single most
  // valuable interaction in the system — the operator sees the consequence of
  // their entry before committing it."
  //
  // Plain subtraction, which is what pickling is: SYSTEM_DESIGN §2 gives it no
  // width change and no edge trim, so scale loss is input minus output. The
  // calc.* mirror is not involved because none of its six formulas describes
  // this stage — reaching for one anyway would be worse than arithmetic.
  //
  // ------------------------------------------------------------------------
  // BOUNDARY — READ BEFORE COPYING THIS INTO A PROCESS CONFIG AT M11
  // ------------------------------------------------------------------------
  //
  // Arithmetic instead of calc.* is correct for PICKLING and ROLLING ONLY.
  // Both have residuals with no formula: scale loss is whatever the acid
  // removed, crop is whatever the shear cut off. Neither is computable from
  // geometry, so there is nothing to call.
  //
  // The other three stages are NOT like this and must not follow this
  // precedent — each has an exact formula in SYSTEM_DESIGN §5:
  //
  //   hr_cutter   calc.widthSplit(inputKg, inputLotWidth, newWidth)
  //   slitting    calc.widthSplit(...) per strip
  //   pipe_mill   calc.millOutput(pieces, cutLength, the SKU's FROZEN kgPerM)
  //
  // A hand-rolled version of any of those would drift from what
  // fn.derive_outputs computes server-side, and the parity suite would not
  // catch it: parity.test.ts compares calc.* against Postgres calc.*, not
  // against whatever a screen decided to do instead.
  //
  // M11 writes six configs under time pressure, and "pickling did plain
  // arithmetic" is exactly the local precedent that spreads. It does not
  // generalise. If a stage has a formula, call the formula.
  const parsed = weightOut === '' ? null : Number(weightOut)
  const outKg = parsed !== null && Number.isFinite(parsed) ? parsed : null

  const lossKg = outKg === null ? null : scenario.weightInKg - outKg
  const lossPct = lossKg === null ? null : (lossKg / scenario.weightInKg) * 100

  // A negative loss means the coil left the acid bath heavier than it went in.
  // Shown as danger rather than hidden: §8 — "Never prevent an operator from
  // recording reality." The supervisor needs to see it, not have it swallowed.
  const status = lossPct === null ? null : lossPct < 0 ? 'danger' : mockTolerance(lossPct, rust)

  const verdictLabel =
    status === 'ok'
      ? t('tolerance.ok')
      : status === 'warn'
        ? t('tolerance.warn')
        : t('tolerance.danger')

  const rustLabel: Record<RustCondition, string> = {
    light: t('operator.rustLight'),
    moderate: t('operator.rustModerate'),
    heavy: t('operator.rustHeavy'),
  }

  // Triple-tap the status bar to reveal the dev panel. No visible chrome:
  // §8 forbids a menu, and this must not become one.
  //
  // TODO(M10): DELETE THIS BEFORE THE OPERATOR SCREEN GOES LIVE.
  //
  // A discoverable gesture that changes tolerance context is a real hazard on
  // a running machine. An operator who finds it — and someone will, because
  // status bars get tapped — can silently move the coil from moderate to heavy
  // rust and turn a reading that needed a supervisor into one that reads ok.
  // That is a data-integrity hole disguised as a convenience, and it defeats
  // the point of recording rust condition at GRN in the first place.
  //
  // It exists here only so all three bands can be seen on a tablet without a
  // rebuild. This file is the demo shell; the real screen at M10 gets neither
  // the gesture nor the panel.
  const taps = useRef<number[]>([])
  function tapStatusBar(): void {
    const now = performance.now()
    taps.current = [...taps.current.filter((ts) => now - ts < 900), now]
    if (taps.current.length >= 3) {
      taps.current = []
      setDevOpen((v) => !v)
    }
  }

  return (
    <ViewportGuard
      labels={{
        title: t('operator.unsupportedTitle'),
        body: t('operator.unsupportedBody'),
      }}
    >
      {/* h-dvh + overflow-hidden: §8 principle 1 — "If an operator scrolls or
          zooms, the design failed and they will go back to the paper register."
          The guard above is what stops that clipping silently: a SAVE button
          below the fold looks like a broken app, not a short screen. */}
      <div
        data-density="operator"
        className="flex h-dvh flex-col overflow-hidden bg-bg text-ink select-none"
      >
        {/* ---------------------------------------------------------------- */}
        {/* Status bar — 48px                                                 */}
        {/* ---------------------------------------------------------------- */}
        <header
          onClick={tapStatusBar}
          className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface px-4"
        >
          <SyncIndicator status="synced" label={t('sync.synced')} />
          <span className="text-(length:--text-body) font-medium text-ink-2">
            {t('operator.process')} · {t('operator.shift')} A
          </span>
        </header>

        {/* ---------------------------------------------------------------- */}
        {/* Dev panel — hidden. Lets all three bands be seen on the tablet    */}
        {/* without a rebuild.                                                */}
        {/* ---------------------------------------------------------------- */}
        {devOpen && (
          <div className="shrink-0 border-b border-border bg-surface px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {(['light', 'moderate', 'heavy'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => {
                    setRust(r)
                  }}
                  aria-pressed={rust === r}
                  className={`min-h-12 rounded-(--radius-control) border px-4 text-(length:--text-body) ${
                    rust === r
                      ? 'border-primary bg-primary text-primary-fg'
                      : 'border-border bg-bg text-ink-2'
                  }`}
                >
                  {rustLabel[r]}
                </button>
              ))}
              <LanguageSwitcher className="ms-auto" />
            </div>
          </div>
        )}

        {/* ---------------------------------------------------------------- */}
        {/* Body                                                              */}
        {/* ---------------------------------------------------------------- */}
        <main className="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
          {/* Lot context — 18px code, 16px detail in ink-2 */}
          <div className="shrink-0">
            <p data-numeric className="text-(length:--text-h2) font-semibold" dir="ltr">
              COIL-2026-0847
            </p>
            <p className="text-(length:--text-body) text-ink-2">
              {t('operator.weightIn')}{' '}
              <span data-numeric>{scenario.weightInKg.toLocaleString('en-US')}</span>{' '}
              {t('common.kg')} ·{' '}
              <span data-numeric>{scenario.widthMm.toLocaleString('en-US')}</span> {t('common.mm')}{' '}
              · {rustLabel[rust]}
            </p>
          </div>

          {/* The number being entered */}
          <WeightDisplay
            value={outKg}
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

          {/* Live derived readout + inline verdict. Never a modal. */}
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-(length:--text-body) text-ink-2">
              {t('operator.loss')}{' '}
              {/* Em dash, never 0 — a missing reading is not a zero reading. */}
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

          {/* Keypad — 64px cells. min-h-0 lets it take the remaining height
            without ever pushing SAVE off-screen. */}
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <NumericKeypad
              value={weightOut}
              onChange={setWeightOut}
              labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
              className="w-full max-w-sm"
            />
          </div>
        </main>

        {/* ---------------------------------------------------------------- */}
        {/* Save — 72px, full width, --primary                                */}
        {/* ---------------------------------------------------------------- */}
        <footer className="shrink-0 px-5 pb-5">
          <button
            type="button"
            data-slot="button"
            data-primary-action="true"
            disabled={outKg === null}
            className="min-h-(--size-touch-operator-primary) w-full rounded-(--radius-control) bg-primary text-(length:--text-h1) font-semibold text-primary-fg disabled:opacity-50"
          >
            {t('operator.save')}
          </button>
        </footer>
      </div>
    </ViewportGuard>
  )
}
