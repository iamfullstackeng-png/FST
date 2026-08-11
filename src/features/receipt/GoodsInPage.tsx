import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { supabase } from '@/shared/lib/supabase'
import { cn } from '@/shared/lib/utils'

/**
 * Goods received. DP-01 M07.
 *
 * The gate: the only place raw steel comes into being. Everything downstream is
 * a transformation of something already here, which is why this is a form and
 * not a job card — there is no input lot to balance against.
 *
 * ---------------------------------------------------------------------------
 * DECLARED AND WEIGHED ARE TWO FIELDS
 * ---------------------------------------------------------------------------
 *
 * The supplier's challan says one number; our weighbridge reads another. Both
 * are entered, both are stored, and the difference is shown live as the clerk
 * types — because that difference is the only evidence that a supplier is
 * consistently light, and it is worth seeing before the lorry leaves.
 *
 * The lot is created from the WEIGHED figure. Every yield for that coil's whole
 * life is measured against what we actually received.
 */

interface Option {
  id: string
  label: string
}

/** Anything beyond this is worth a second look before the lorry leaves. */
const VARIANCE_LIMIT_PCT = 0.5

export function GoodsInPage() {
  const { t } = useTranslation()
  const [suppliers, setSuppliers] = useState<Option[]>([])
  const [grades, setGrades] = useState<Option[]>([])
  const [refFailed, setRefFailed] = useState<string | null>(null)

  const [supplierId, setSupplierId] = useState('')
  const [gradeId, setGradeId] = useState('')
  const [heatNo, setHeatNo] = useState('')
  const [vehicle, setVehicle] = useState('')
  const [declared, setDeclared] = useState('')
  const [weighed, setWeighed] = useState('')
  const [thickness, setThickness] = useState('')
  const [width, setWidth] = useState('')
  const [rust, setRust] = useState<'light' | 'moderate' | 'heavy'>('light')

  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [s, g] = await Promise.all([
        supabase.from('supplier').select('id, name').order('name'),
        supabase.from('steel_grade').select('id, code, name').order('code'),
      ])
      if (cancelled) return
      // A form whose dropdowns failed silently is a form that cannot be
      // submitted for a reason nobody can see.
      if (s.error !== null || g.error !== null) {
        setRefFailed((s.error ?? g.error)?.message ?? 'unknown')
        return
      }
      setSuppliers((s.data ?? []).map((r) => ({ id: r.id, label: r.name })))
      setGrades((g.data ?? []).map((r) => ({ id: r.id, label: `${r.code} · ${r.name}` })))
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const declaredKg = declared === '' ? null : Number(declared)
  const weighedKg = weighed === '' ? null : Number(weighed)

  // Live, signed, and shown as the clerk types. Signed because a supplier who is
  // always light and one who is always generous are different problems, and
  // abs() would hide the only pattern worth finding.
  const variance = useMemo(() => {
    if (declaredKg === null || weighedKg === null || declaredKg <= 0) return null
    if (Number.isNaN(declaredKg) || Number.isNaN(weighedKg)) return null
    return ((weighedKg - declaredKg) / declaredKg) * 100
  }, [declaredKg, weighedKg])

  const overLimit = variance !== null && Math.abs(variance) > VARIANCE_LIMIT_PCT

  const ready =
    supplierId !== '' &&
    // Required, because coil_receipt.grade_id is NOT NULL — steel arrives AS a
    // grade, and a coil whose grade nobody recorded cannot be certified or
    // matched to an order later.
    gradeId !== '' &&
    heatNo.trim() !== '' &&
    declaredKg !== null &&
    weighedKg !== null &&
    declaredKg > 0 &&
    weighedKg > 0

  async function submit(): Promise<void> {
    if (!ready || busy) return
    // Narrowed here rather than asserted: `ready` already proves these are
    // numbers, but the compiler cannot see through it, and a non-null assertion
    // would be a claim nobody re-checks when `ready` changes.
    if (declaredKg === null || weighedKg === null) return
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      const { data, error: rpcError } = await supabase.rpc('receive_coil', {
        p_client_uuid: crypto.randomUUID(),
        p_supplier_id: supplierId,
        p_heat_no: heatNo.trim(),
        p_declared_kg: declaredKg,
        p_actual_kg: weighedKg,
        p_grade_id: gradeId,
        p_rust: rust,
        // Omitted rather than passed as null: the function defaults each of
        // these, and exactOptionalPropertyTypes treats "absent" and "present and
        // undefined" as different things.
        ...(thickness !== '' && { p_thickness_mm: Number(thickness) }),
        ...(width !== '' && { p_width_mm: Number(width) }),
        ...(vehicle.trim() !== '' && { p_vehicle_no: vehicle.trim() }),
      })
      if (rpcError) throw new Error(rpcError.message)
      setSaved(String(data))
      // Cleared so the next lorry does not inherit the last one's heat number,
      // which is exactly how two coils end up sharing an identity. The supplier
      // and vehicle stay: a lorry usually carries more than one coil.
      setHeatNo('')
      setDeclared('')
      setWeighed('')
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setBusy(false)
    }
  }

  if (refFailed !== null) {
    return (
      <div
        role="alert"
        className="m-6 rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-4"
      >
        <p className="text-body font-semibold text-danger">{t('goodsIn.refFailed')}</p>
        <p dir="ltr" className="mt-1 text-caption text-danger">
          {refFailed}
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-6">
      <h1 className="text-h1 font-bold text-ink">{t('goodsIn.title')}</h1>
      <p className="mt-1 text-body text-ink-2">{t('goodsIn.strapline')}</p>

      <form
        className="mt-6 flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t('goodsIn.supplier')}
            value={supplierId}
            onChange={setSupplierId}
            options={suppliers}
          />
          <Select
            label={t('goodsIn.grade')}
            value={gradeId}
            onChange={setGradeId}
            options={grades}
          />
          <Field label={t('goodsIn.heatNo')} value={heatNo} onChange={setHeatNo} mono />
          <Field label={t('goodsIn.vehicle')} value={vehicle} onChange={setVehicle} mono />
        </div>

        {/* The two weights, side by side, because comparing them IS the job. */}
        <fieldset className="rounded-(--radius-card) border-(length:--rule) border-border bg-surface p-4">
          <legend className="px-1 text-label font-bold uppercase tracking-[0.06em] text-ink-2">
            {t('goodsIn.weights')}
          </legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('goodsIn.declared')}
              value={declared}
              onChange={setDeclared}
              numeric
              hint={t('goodsIn.declaredHint')}
            />
            <Field
              label={t('goodsIn.weighed')}
              value={weighed}
              onChange={setWeighed}
              numeric
              hint={t('goodsIn.weighedHint')}
            />
          </div>

          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="text-body text-ink-2">{t('goodsIn.difference')}</span>
            <span
              data-numeric
              className={cn(
                'text-h2 font-bold',
                variance === null ? 'text-ink-3' : overLimit ? 'text-warn-ink' : 'text-ok'
              )}
            >
              {/* An em dash until both weights are in. Never 0 — "no difference"
                  and "not weighed yet" are different facts. */}
              {variance === null || weighedKg === null || declaredKg === null
                ? '—'
                : `${weighedKg - declaredKg > 0 ? '+' : ''}${(weighedKg - declaredKg).toLocaleString('en-US')} kg · ${variance.toFixed(2)}%`}
            </span>
          </div>

          {overLimit && (
            // Flagged, never blocked. The steel is in the yard whatever the
            // paperwork says, and a system that refuses to record it gets a
            // parallel paper register kept beside it.
            <p
              role="status"
              className="mt-3 rounded-(--radius-control) border-(length:--rule) border-warn-border bg-warn-surface px-3 py-2 text-body text-warn"
            >
              {t('goodsIn.overTolerance', { limit: VARIANCE_LIMIT_PCT })}
            </p>
          )}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('goodsIn.thickness')} value={thickness} onChange={setThickness} numeric />
          <Field label={t('goodsIn.width')} value={width} onChange={setWidth} numeric />
          <Select
            label={t('goodsIn.rust')}
            value={rust}
            onChange={(v) => {
              setRust(v as 'light' | 'moderate' | 'heavy')
            }}
            options={[
              { id: 'light', label: t('goodsIn.rustLight') },
              { id: 'moderate', label: t('goodsIn.rustModerate') },
              { id: 'heavy', label: t('goodsIn.rustHeavy') },
            ]}
            required
          />
        </div>
        {/* Rust is not cosmetic: it selects the tolerance band pickling will be
            judged against, so a coil logged as light and pickled like heavy
            reads as theft on the yield report. */}
        <p className="-mt-2 text-caption text-ink-3">{t('goodsIn.rustNote')}</p>

        {error !== null && (
          <p role="alert" className="text-body font-semibold text-danger">
            {error}
          </p>
        )}
        {saved !== null && (
          <p
            role="status"
            className="rounded-(--radius-card) border-(length:--rule) border-ok-border bg-ok-surface px-3 py-2.5 text-body font-semibold text-ok"
          >
            {t('goodsIn.saved')}
          </p>
        )}

        <div>
          <button
            type="submit"
            data-slot="button"
            disabled={!ready || busy}
            className="rounded-(--radius-control) bg-primary px-6 text-body font-bold text-primary-fg disabled:opacity-50"
          >
            {busy ? t('common.loading') : t('goodsIn.save')}
          </button>
        </div>
      </form>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  numeric = false,
  mono = false,
  hint,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  numeric?: boolean
  mono?: boolean
  hint?: string
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-label font-bold uppercase tracking-[0.06em] text-ink-2">{label}</span>
      <input
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
        }}
        {...(numeric ? { inputMode: 'decimal' as const } : {})}
        dir="ltr"
        className={cn(
          'min-h-(--size-touch-supervisor) rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-3 text-body',
          (numeric || mono) && 'font-mono'
        )}
      />
      {hint !== undefined && <span className="text-caption text-ink-3">{hint}</span>}
    </label>
  )
}

function Select({
  label,
  value,
  onChange,
  options,
  required = false,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  options: Option[]
  required?: boolean
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-label font-bold uppercase tracking-[0.06em] text-ink-2">{label}</span>
      <select
        data-slot="select-trigger"
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
        }}
        className="min-h-(--size-touch-supervisor) rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-3 text-body"
      >
        {!required && <option value="">—</option>}
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}
