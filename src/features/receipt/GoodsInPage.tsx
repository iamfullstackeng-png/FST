import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { supabase } from '@/shared/lib/supabase'
import { useCurrentRole } from '@/shared/lib/use-current-role'
import { cn } from '@/shared/lib/utils'

/**
 * Goods received. DP-01 M07.
 *
 * The gate: the only place raw steel comes into being. Everything downstream is
 * a transformation of something already here, which is why this is a form and
 * not a job card — there is no input lot to balance against.
 *
 * ---------------------------------------------------------------------------
 * ONE WEIGHT, ON THE OWNER'S INSTRUCTION — AND WHAT IT COST
 * ---------------------------------------------------------------------------
 *
 * This screen used to take TWO weights: the supplier's challan figure and our
 * own weighbridge reading, with the signed difference shown live as the clerk
 * typed. That difference was the only evidence in the system that a supplier is
 * consistently short-loading, and it was shown before the lorry left the yard
 * because that is the only moment anyone can do anything about it.
 *
 * The plant owner asked for a single field, and chose the DECLARED figure. That
 * is recorded here rather than argued with, but the consequences are real and
 * belong next to the code that causes them:
 *
 *   - Supplier variance detection is gone. Nothing in the system now compares
 *     what was promised against what arrived, so a supplier who is reliably 2%
 *     light is invisible.
 *
 *   - Every yield downstream is now measured against the SUPPLIER'S number.
 *     receive_coil derives the opening lot weight from the actual figure, and
 *     the actual figure is now whatever the challan said. If a challan overstates
 *     a coil by 100 kg, that 100 kg reappears as a loss at whichever stage
 *     happens to be running when the shortfall shows up — and the operator
 *     standing at that machine wears it.
 *
 * Restoring it is a small change: put the second field back and stop passing
 * `declaredKg` twice in `submit`. The RPC still takes both arguments and the
 * database still stores both columns, so nothing has been thrown away.
 */

interface Option {
  id: string
  label: string
}

export function GoodsInPage() {
  const { t } = useTranslation()
  // Chooses the sentence, never grants anything — see the hook's own note. The
  // insert policy remains the only thing that decides.
  const { role, loading: roleLoading } = useCurrentRole()
  const [suppliers, setSuppliers] = useState<Option[]>([])
  const [grades, setGrades] = useState<Option[]>([])
  const [refFailed, setRefFailed] = useState<string | null>(null)

  const [supplierId, setSupplierId] = useState('')
  const [gradeId, setGradeId] = useState('')
  const [heatNo, setHeatNo] = useState('')
  // The name the floor will use. See 0055: a lot code tells COIL-2026-0027 from
  // COIL-2026-0227 by one digit in the middle, which is not something a man in
  // gloves should have to do before typing a weight against one of them.
  const [nickname, setNickname] = useState('')
  const [vehicle, setVehicle] = useState('')
  const [declared, setDeclared] = useState('')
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
        // ACTIVE ONLY. A retired supplier is one the plant has stopped buying
        // from, and offering it here is how a coil gets booked against a
        // relationship that ended two years ago.
        //
        // This filters the PICKER, not the data. Nothing deletes a supplier —
        // coil_receipt references it ON DELETE RESTRICT and there is no delete
        // policy — so a receipt already recorded against a now-retired supplier
        // still resolves its name wherever it is displayed. Any screen showing a
        // past receipt must join `supplier` WITHOUT this filter, or it will
        // render a receipt whose supplier appears to have vanished.
        supabase.from('supplier').select('id, name').eq('is_active', true).order('name'),
        supabase.from('steel_grade').select('id, code, name').order('code'),
      ])
      if (cancelled) return
      // A form whose dropdowns failed silently is a form that cannot be
      // submitted for a reason nobody can see. Note this is an ERROR state and
      // not an empty picker: "the list could not be loaded" and "this plant has
      // no suppliers" send a clerk to two different places, and the second one
      // ends with a duplicate the unique constraint rejects.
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

  const ready =
    supplierId !== '' &&
    // Required, because coil_receipt.grade_id is NOT NULL — steel arrives AS a
    // grade, and a coil whose grade nobody recorded cannot be certified or
    // matched to an order later.
    gradeId !== '' &&
    heatNo.trim() !== '' &&
    declaredKg !== null &&
    !Number.isNaN(declaredKg) &&
    declaredKg > 0

  async function submit(): Promise<void> {
    if (!ready || busy) return
    // Narrowed here rather than asserted: `ready` already proves this is a
    // number, but the compiler cannot see through it, and a non-null assertion
    // would be a claim nobody re-checks when `ready` changes.
    if (declaredKg === null) return
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      const { data, error: rpcError } = await supabase.rpc('receive_coil', {
        p_client_uuid: crypto.randomUUID(),
        p_supplier_id: supplierId,
        p_heat_no: heatNo.trim(),
        ...(nickname.trim() !== '' && { p_nickname: nickname.trim() }),
        p_declared_kg: declaredKg,
        // The SAME number, twice. The RPC still takes both because the schema
        // still has both columns; with one field on the form there is only one
        // figure to give it. Every variance in the database is now structurally
        // zero — which is honest (nothing was independently weighed) and is why
        // the variance readout was removed rather than left showing 0.00%.
        p_actual_kg: declaredKg,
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
      setNickname('')
      setDeclared('')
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

      {/* Said BEFORE the form rather than after a failed save. A supervisor used
          to fill this in, press Save and get the raw policy string back — which
          is true, and reads as a broken system rather than as someone else's
          screen. `role === null` is "not determined" and says nothing: a failed
          lookup must not lock a clerk out of a screen that works. */}
      {!roleLoading && role !== null && role !== 'office' && (
        <div
          role="status"
          className="mt-4 rounded-(--radius-card) border-(length:--rule) border-warn-border bg-warn-surface px-4 py-3"
        >
          <p className="text-body font-semibold text-warn-ink">{t('goodsIn.officeOnlyTitle')}</p>
          <p className="mt-1 text-body text-warn-ink">
            {t('goodsIn.officeOnlyBody', { role: t(`role.${role}`) })}
          </p>
        </div>
      )}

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
          <Field
            label={t('goodsIn.nickname')}
            value={nickname}
            onChange={setNickname}
            hint={t('goodsIn.nicknameHint')}
          />
          <Field label={t('goodsIn.vehicle')} value={vehicle} onChange={setVehicle} mono />
        </div>

        {/* One weight, one label. The fieldset that used to wrap this existed to
            group the challan figure against the weighbridge figure and show the
            difference; with a single field its legend just repeated the field's
            own label — the screen said "WEIGHT" twice, one above the other. */}
        <div className="sm:max-w-xs">
          <Field
            label={t('goodsIn.weights')}
            value={declared}
            onChange={setDeclared}
            numeric
            hint={t('goodsIn.declaredOnlyHint')}
          />
        </div>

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
            // Disabled for a role the insert policy will refuse. Not a security
            // measure — the policy is — but pressing a button that cannot work
            // is how the raw RLS message reached a supervisor in the first place.
            disabled={!ready || busy || (!roleLoading && role !== null && role !== 'office')}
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
