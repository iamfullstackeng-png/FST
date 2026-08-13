import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { JOB_CARD_CONFIGS } from '@/features/job-cards/configs'
import { JobCardScreen } from '@/features/job-cards/engine/JobCardScreen'
import type { ProcessType } from '@/features/job-cards/engine/types'
import { supabase } from '@/shared/lib/supabase'
import { PinGate } from '@/shared/ui/pin-gate'

/**
 * The wall tablet, for whichever stage this tablet is bolted to.
 *
 * One route, `/operator/:process`, rather than six copies of operator-pickling.
 * DP-01 M11: "Configuration, not code." The engine renders whatever config it is
 * handed, so the only per-stage facts here are which config to load and which
 * machine at this plant runs that process — and both are lookups, not branches.
 *
 * A URL naming a process with no config is a 404 in prose, not a blank screen:
 * five of the six stages have a job card and `receipt` deliberately does not.
 */

/** URL segments are kebab-case; process_type is snake_case. */
const SLUGS: Record<string, ProcessType> = {
  'hr-cutter': 'hr_cutter',
  pickling: 'pickling',
  rolling: 'rolling',
  slitting: 'slitting',
  'pipe-mill': 'pipe_mill',
}

/**
 * The tolerance bands, for the LIVE readout only.
 *
 * fn.evaluate_tolerance re-runs server-side inside the status trigger and is
 * what actually decides. These exist so the operator sees the verdict as they
 * type — §8 calls that "the single most valuable interaction in the system" —
 * and they are deliberately the same numbers the seed loads into tolerance_rule.
 */
const BANDS: Record<ProcessType, { okMax: number; ceiling: number }> = {
  receipt: { okMax: 0.5, ceiling: 2.0 },
  hr_cutter: { okMax: 3.0, ceiling: 6.0 },
  pickling: { okMax: 2.5, ceiling: 5.0 },
  rolling: { okMax: 1.5, ceiling: 3.0 },
  slitting: { okMax: 2.0, ceiling: 4.0 },
  pipe_mill: { okMax: 4.0, ceiling: 8.0 },
}

/** The operator-selectable reason offered when the verdict is not ok. */
function reasonCodeFor(process: ProcessType, status: 'warn' | 'danger'): string {
  const config = JOB_CARD_CONFIGS[process]
  const codes = config?.scrapCategories ?? []
  // The heavier verdict takes the first code, which the configs order as the
  // "over" reason; a check takes the second where one exists.
  return status === 'danger' ? (codes[0] ?? '') : (codes[1] ?? codes[0] ?? '')
}

/**
 * Which account this tablet signs in as.
 *
 * Derived from the stage, because the gate needs it BEFORE any query can run —
 * an unauthenticated tablet cannot look up its own machine. The seed addresses
 * operators the same way, so the two cannot drift apart silently.
 *
 * Pickling keeps its original address: it was seeded before the other five
 * existed, and renaming a working account to make a pattern tidy is how a demo
 * breaks an hour before it is given.
 */
function operatorEmail(slug: string): string {
  return slug === 'pickling' ? 'operator@foreststeel.local' : `${slug}@foreststeel.local`
}

export function OperatorStage() {
  const { process: slug } = useParams<{ process: string }>()
  const processType = slug === undefined ? undefined : SLUGS[slug]
  const config = processType === undefined ? undefined : JOB_CARD_CONFIGS[processType]

  if (processType === undefined || config === undefined) {
    return <UnknownStage slug={slug ?? ''} />
  }

  // ---------------------------------------------------------------------------
  // `key` MAKES THE REMOUNT EXPLICIT. IT IS NOT CURRENTLY WHAT CAUSES IT.
  // ---------------------------------------------------------------------------
  //
  // Every stage lives at ONE route pattern, `/operator/:process`, so moving from
  // the cutter to rolling changes only a param. The obvious worry is that React
  // reconciles rather than remounts and the card state survives the move — the
  // lot in hand, the typed weight, the size rows.
  //
  // MEASURED, not assumed: it does not. React Router's data router already
  // remounts the route element when the param changes, and a component test
  // with this key removed still shows the destination coming up empty
  // (`operator-stage-navigation.test.tsx`, and the probe that produced this
  // note showed StageScreen re-entering its `Loading…` branch with a fresh
  // ctx). The reported "rolling still shows 2,400 kg" was NOT this: it was the
  // PIN gate letting one machine's operator work another's tablet, every card
  // then being refused by RLS, and the refusal being swallowed.
  //
  // The key stays because the guarantee is worth stating in the code rather
  // than inheriting from a router's reconciliation details — v7 changes those
  // (see the startTransition future-flag warning) and a stage that quietly
  // starts holding the previous machine's coil is not a failure anyone would
  // catch by eye. It is a belt to the router's braces, and the test above is
  // what actually holds the line.
  return (
    <PinGate
      key={processType}
      email={operatorEmail(slug ?? '')}
      machineLabel={slug ?? ''}
    >
      <StageScreen processType={processType} />
    </PinGate>
  )
}

function UnknownStage({ slug }: { slug: string }) {
  const { t } = useTranslation()
  return (
    <div
      data-density="operator"
      role="alert"
      className="flex h-dvh flex-col items-center justify-center gap-3 px-8 text-center"
    >
      <p className="text-h1 font-semibold text-danger">{t('operator.noStageTitle')}</p>
      <p className="text-body text-ink-2">{t('operator.noStageBody')}</p>
      <p dir="ltr" data-numeric className="text-caption text-ink-3">
        /operator/{slug}
      </p>
    </div>
  )
}

function StageScreen({ processType }: { processType: ProcessType }) {
  const { t } = useTranslation()
  const [ctx, setCtx] = useState<{ machineId: string; shiftId: string; label: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      // The machine that runs THIS process at this plant. Not the operator's own
      // machine as the pickling screen did — that read the first worker row with
      // any machine, which happened to be right when only one stage existed and
      // would have put every tablet on the pickling line.
      const { data: machine, error: mErr } = await supabase
        .from('machine')
        .select('id, code, name_en')
        .eq('process_type', processType)
        .eq('is_active', true)
        .order('code')
        .limit(1)
        .maybeSingle()

      const { data: shift, error: sErr } = await supabase
        .from('shift')
        .select('id')
        .eq('code', 'A')
        .maybeSingle()

      if (cancelled) return
      if (mErr ?? sErr) {
        setError((mErr ?? sErr)?.message ?? 'unknown')
        return
      }
      if (machine?.id && shift?.id) {
        setCtx({ machineId: machine.id, shiftId: shift.id, label: machine.code })
      } else {
        // Says which fact is missing. "No machine for rolling" sends someone to
        // the admin screen; a blank tablet sends them to the supervisor.
        setError(
          machine?.id ? 'no open shift at this plant' : `no active machine for ${processType}`
        )
      }
    })()
    return () => {
      cancelled = true
    }
  }, [processType])

  if (error !== null) {
    return (
      <div
        data-density="operator"
        role="alert"
        className="flex h-dvh flex-col items-center justify-center gap-3 px-8 text-center"
      >
        <p className="text-h1 font-semibold text-danger">{t('common.error')}</p>
        <p dir="ltr" className="text-body text-ink-2">
          {error}
        </p>
      </div>
    )
  }

  if (ctx === null) {
    return (
      <div data-density="operator" className="flex h-dvh items-center justify-center">
        <p className="text-h2 text-ink-2">{t('common.loading')}</p>
      </div>
    )
  }

  const config = JOB_CARD_CONFIGS[processType]
  if (config === undefined) return <UnknownStage slug={processType} />

  const band = BANDS[processType]

  return (
    <JobCardScreen
      config={config}
      machineId={ctx.machineId}
      shiftId={ctx.shiftId}
      evaluateTolerance={(lossPct) =>
        lossPct > band.ceiling ? 'danger' : lossPct <= band.okMax ? 'ok' : 'warn'
      }
      reasonCodeFor={(status) => reasonCodeFor(processType, status)}
      toleranceLimitPct={band.okMax}
      machineLabel={t(`nav.stage${STAGE_LABEL[processType]}`)}
    />
  )
}

/** i18n suffixes, so the topbar names the stage rather than a machine code. */
const STAGE_LABEL: Record<ProcessType, string> = {
  receipt: 'Receipt',
  hr_cutter: 'HrCutter',
  pickling: 'Pickling',
  rolling: 'Rolling',
  slitting: 'Slitting',
  pipe_mill: 'PipeMill',
}
