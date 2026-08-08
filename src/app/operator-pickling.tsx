import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { JobCardScreen } from '@/features/job-cards/engine/JobCardScreen'
import { picklingConfig } from '@/features/job-cards/configs/pickling'
import { supabase } from '@/shared/lib/supabase'
import { SignInGate } from '@/shared/ui/sign-in-gate'

/**
 * The live pickling screen, at /operator/pickling.
 *
 * Unlike /operator/demo this talks to the real database: it reads lots from
 * v_lot_current and submits through submit_pickling_card.
 */

// The seeded bands from 0008, for the LIVE readout only. fn.evaluate_tolerance
// re-runs server-side inside the status trigger and is what actually decides.
const OK_BANDS = { light: [1.0, 1.5], moderate: [1.5, 2.5], heavy: [2.5, 4.0] } as const
const APPROVAL_CEILING_PCT = 5.0

function evaluateTolerance(lossPct: number): 'ok' | 'warn' | 'danger' {
  if (lossPct > APPROVAL_CEILING_PCT) return 'danger'
  const [min, max] = OK_BANDS.moderate
  return lossPct >= min && lossPct <= max ? 'ok' : 'warn'
}

// PKL-OVER and PKL-SURFACE are the operator-selectable codes on the pickling
// config; the derived-only PKL-SCALE is deliberately not among them (DP-01 M12).
function reasonCodeFor(status: 'warn' | 'danger'): string {
  return status === 'danger' ? 'PKL-OVER' : 'PKL-SURFACE'
}

export function OperatorPickling() {
  const { t, i18n } = useTranslation()
  const [ctx, setCtx] = useState<{ machineId: string; shiftId: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // ---------------------------------------------------------------------------
  // URDU IS SCOPED TO THIS SCREEN, and restored on the way out.
  // ---------------------------------------------------------------------------
  //
  // §8 principle 4 makes shop-floor screens Urdu-first and office screens
  // English-first. Calling changeLanguage without restoring it changed the app
  // GLOBALLY and PERSISTED to localStorage, so opening the operator screen once
  // left the supervisor's approval queue in Urdu -- on his own laptop, until he
  // found a language switcher.
  //
  // The previous language is captured on entry and put back on unmount, so this
  // screen's preference never escapes it.
  useEffect(() => {
    const previous = i18n.language
    if (previous !== 'ur') void i18n.changeLanguage('ur')
    return () => {
      if (previous !== 'ur') void i18n.changeLanguage(previous)
    }
  }, [i18n])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      // The operator's own machine, from their worker row. Not a picker: an
      // operator has exactly one machine (SYSTEM_DESIGN §6).
      const { data: worker, error: wErr } = await supabase
        .from('worker')
        .select('machine_id')
        .not('machine_id', 'is', null)
        .limit(1)
        .maybeSingle()
      const { data: shift, error: sErr } = await supabase
        .from('shift')
        .select('id')
        .eq('code', 'A')
        .maybeSingle()
      if (cancelled) return
      if (wErr ?? sErr) {
        setError((wErr ?? sErr)?.message ?? 'unknown')
        return
      }
      if (worker?.machine_id && shift?.id) {
        setCtx({ machineId: worker.machine_id, shiftId: shift.id })
      } else {
        setError('no machine or shift visible for this login')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  if (error !== null) {
    return (
      <div
        role="alert"
        className="flex h-dvh flex-col items-center justify-center gap-3 px-8 text-center"
      >
        <p className="text-[length:--text-h1] font-semibold text-danger">{t('common.error')}</p>
        <p dir="ltr" className="text-[length:--text-body] text-ink-2">
          {error}
        </p>
      </div>
    )
  }

  if (ctx === null) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <p className="text-[length:--text-h2] text-ink-2">{t('common.loading')}</p>
      </div>
    )
  }

  return (
    <SignInGate suggestedEmail="operator@foreststeel.local">
      <JobCardScreen
        config={picklingConfig}
        machineId={ctx.machineId}
        shiftId={ctx.shiftId}
        evaluateTolerance={evaluateTolerance}
        reasonCodeFor={reasonCodeFor}
      />
    </SignInGate>
  )
}
