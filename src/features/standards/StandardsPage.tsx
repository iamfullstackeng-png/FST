import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import {
  fetchExpectedLossBands,
  fetchLabourRoles,
  fetchMachineStandards,
  fetchProcessSettings,
  fetchProductionStandard,
  fetchShiftHours,
  saveEdgeTrim,
  saveExpectedLossBand,
  saveLabourRole,
  saveMachineStandard,
  saveProductionStandard,
  setLabourRoleActive,
  type ExpectedLossBand,
  type LabourRole,
  type MachineStandard,
  type ProcessSetting,
  type ProductionStandard,
  type ShiftHours,
} from '@/features/standards/api'
import { useCurrentRole } from '@/shared/lib/use-current-role'
import { cn } from '@/shared/lib/utils'

/**
 * Item 9 — the settings the client controls without a developer.
 *
 * ---------------------------------------------------------------------------
 * WHAT IS ON THIS SCREEN THAT IS NOT A NEW TABLE
 * ---------------------------------------------------------------------------
 *
 * Four of the six panels edit things that already existed and were simply not
 * reachable:
 *
 *   Expected loss %   is tolerance_rule's `ok` band, per process per rust
 *                     condition. It has been driving the balance engine since
 *                     0008; nothing on any screen could change it.
 *   Edge trim         is process_setting.edge_trim_mm, which 0016 left with RLS
 *                     on and no policies at all — readable by nobody.
 *   Per machine       is four columns added to `machine`, so the office write
 *                     policy that already governs machines governs these too.
 *   Shift hours       are derived from shift.start_time / end_time and shown
 *                     READ-ONLY here, because a second number for the same fact
 *                     is how two answers to "how long is the night shift" get
 *                     into one system.
 *
 * Only the production constants and the labour rates are new rows. A settings
 * module's job is to make the plant's real numbers editable, not to invent a
 * parallel set that looks authoritative and drives nothing.
 *
 * OFFICE DENSITY. A clerk comparing six machines needs them all on screen.
 *
 * READING IS EVERYONE'S, WRITING IS THE OFFICE'S — said up front rather than
 * after a failed save, the lesson Goods In paid for.
 */

export function StandardsPage() {
  const { t } = useTranslation()
  const { role, plantId, loading: roleLoading } = useCurrentRole()
  const canWrite = !roleLoading && role === 'office'

  return (
    <div data-density="office" className="mx-auto w-full max-w-5xl px-6 py-6">
      <h1 className="text-h1 font-bold text-ink">{t('standards.title')}</h1>
      <p className="mt-1 text-body text-ink-2">{t('standards.strapline')}</p>

      {!roleLoading && role !== null && role !== 'office' && (
        <p
          role="status"
          className="mt-4 rounded-(--radius-card) border-(length:--rule) border-warn-border bg-warn-surface px-4 py-3 text-body text-warn-ink"
        >
          {t('standards.readOnly', { role: t(`role.${role}`) })}
        </p>
      )}

      <ProductionPanel canWrite={canWrite} plantId={plantId} />
      <ExpectedLossPanel canWrite={canWrite} />
      <EdgeTrimPanel canWrite={canWrite} />
      <MachinePanel canWrite={canWrite} />
      <LabourPanel canWrite={canWrite} plantId={plantId} />
      <ShiftPanel />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shared shell
// ---------------------------------------------------------------------------

/**
 * A panel that keeps "not loaded" and "nothing recorded" apart.
 *
 * On a settings screen the distinction has teeth: a failed read rendered as an
 * empty list invites a clerk to type in a standard that already exists, and the
 * unique constraint then refuses them for a reason they cannot see.
 */
function Panel({
  title,
  description,
  query,
  isEmpty = false,
  children,
}: {
  title: string
  description: string
  query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown }
  isEmpty?: boolean
  children: React.ReactNode
}) {
  const { t } = useTranslation()

  return (
    <section className="mt-8">
      <h2 className="text-h2 font-bold text-ink">{title}</h2>
      <p className="mt-1 text-caption text-ink-2">{description}</p>

      <div className="mt-3">
        {query.isLoading ? (
          <p className="text-body text-ink-2">{t('common.loading')}</p>
        ) : query.isError ? (
          <div
            role="alert"
            className="rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-4"
          >
            <p className="text-body font-semibold text-danger">{t('standards.loadFailed')}</p>
            <p dir="ltr" className="mt-1 text-caption text-danger">
              {query.error instanceof Error ? query.error.message : ''}
            </p>
            <button
              type="button"
              data-slot="button"
              onClick={() => void query.refetch()}
              className="mt-3 min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-4 text-body"
            >
              {t('common.retry')}
            </button>
          </div>
        ) : isEmpty ? (
          <p className="text-body text-ink-2">{t('standards.empty')}</p>
        ) : (
          children
        )}
      </div>
    </section>
  )
}

/**
 * A number box.
 *
 * EMPTY IS ALLOWED and means "not recorded". It is not the same as 0, and the
 * api layer writes NULL for it — a machine nobody has metered is not a machine
 * that draws no power.
 */
function NumField({
  label,
  value,
  onChange,
  unit,
  disabled = false,
  hint,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  unit?: string
  disabled?: boolean
  hint?: string
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label font-bold uppercase tracking-[0.06em] text-ink-2">{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="number"
          step="any"
          dir="ltr"
          inputMode="decimal"
          value={value}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.value)
          }}
          className="min-h-(--size-touch-office) w-32 rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-3 font-mono text-body disabled:opacity-60"
        />
        {unit !== undefined && <span className="text-caption text-ink-3">{unit}</span>}
      </span>
      {hint !== undefined && <span className="text-caption text-ink-3">{hint}</span>}
    </label>
  )
}

function SaveRow({
  canWrite,
  pending,
  error,
  onSave,
}: {
  canWrite: boolean
  pending: boolean
  error: string | null
  onSave: () => void
}) {
  const { t } = useTranslation()
  if (!canWrite) return null
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <button
        type="button"
        data-slot="button"
        disabled={pending}
        onClick={onSave}
        className="min-h-(--size-touch-office) rounded-(--radius-control) bg-primary px-5 text-body font-bold text-primary-fg disabled:opacity-50"
      >
        {pending ? t('common.loading') : t('common.save')}
      </button>
      {error !== null && (
        <p role="alert" className="text-body font-semibold text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

/** Save state shared by every panel: the pending flag and the last message. */
function useSave(fn: () => Promise<void>, invalidate: string[]) {
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: fn,
    onSuccess: () => {
      setError(null)
      void qc.invalidateQueries({ queryKey: invalidate })
    },
    onError: (e: unknown) => {
      setError(e instanceof Error ? e.message : 'save failed')
    },
  })

  return {
    error,
    pending: mutation.isPending,
    run: () => {
      mutation.mutate()
    },
  }
}

// ---------------------------------------------------------------------------
// 1. Production
// ---------------------------------------------------------------------------

function ProductionPanel({ canWrite, plantId }: { canWrite: boolean; plantId: string | null }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['standards', 'production'],
    queryFn: fetchProductionStandard,
    staleTime: 30_000,
  })

  const row = query.data ?? null

  return (
    <Panel
      title={t('standards.production')}
      description={t('standards.productionHint')}
      query={query}
      isEmpty={row === null}
    >
      {row !== null && (
        // KEYED ON THE ROW, so the form's state is INITIALISED from the server
        // rather than synchronised to it in an effect. Copying fetched data into
        // state inside useEffect cascades a render on every refetch and quietly
        // discards whatever the clerk had half-typed when one lands.
        <ProductionForm key={row.plant_id} row={row} canWrite={canWrite} plantId={plantId} />
      )}
    </Panel>
  )
}

function ProductionForm({
  row,
  canWrite,
  plantId,
}: {
  row: ProductionStandard
  canWrite: boolean
  plantId: string | null
}) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    pipe_length_m: String(row.pipe_length_m),
    steel_density: String(row.steel_density),
    electricity_rate_per_unit:
      row.electricity_rate_per_unit === null ? '' : String(row.electricity_rate_per_unit),
  })

  const save = useSave(
    () => saveProductionStandard(plantId ?? '', form),
    ['standards', 'production']
  )

  return (
    <>
      <div className="flex flex-wrap gap-6">
        <NumField
          label={t('standards.pipeLength')}
          value={form.pipe_length_m}
          onChange={(v) => {
            setForm((f) => ({ ...f, pipe_length_m: v }))
          }}
          unit={t('common.metres')}
          disabled={!canWrite}
          hint={t('standards.pipeLengthHint')}
        />
        <NumField
          label={t('standards.density')}
          value={form.steel_density}
          onChange={(v) => {
            setForm((f) => ({ ...f, steel_density: v }))
          }}
          unit="g/cm³"
          disabled={!canWrite}
          hint={t('standards.densityHint')}
        />
        <NumField
          label={t('standards.electricityRate')}
          value={form.electricity_rate_per_unit}
          onChange={(v) => {
            setForm((f) => ({ ...f, electricity_rate_per_unit: v }))
          }}
          unit={t('standards.perUnit')}
          disabled={!canWrite}
          hint={t('standards.electricityRateHint')}
        />
      </div>
      <SaveRow canWrite={canWrite} pending={save.pending} error={save.error} onSave={save.run} />
    </>
  )
}

// ---------------------------------------------------------------------------
// 2. Expected loss — the tolerance engine's own `ok` bands
// ---------------------------------------------------------------------------

function ExpectedLossPanel({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['standards', 'loss-bands'],
    queryFn: fetchExpectedLossBands,
    staleTime: 30_000,
  })

  const rows = query.data ?? []

  return (
    <Panel
      title={t('standards.expectedLoss')}
      description={t('standards.expectedLossHint')}
      query={query}
      isEmpty={rows.length === 0}
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr className="border-b-(length:--rule) border-border">
            <Th>{t('standards.process')}</Th>
            <Th>{t('standards.condition')}</Th>
            <Th end>{t('standards.minPct')}</Th>
            <Th end>{t('standards.maxPct')}</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {rows.map((band: ExpectedLossBand) => (
            <BandRow key={band.id} band={band} canWrite={canWrite} />
          ))}
        </tbody>
      </table>
    </Panel>
  )
}

function BandRow({ band, canWrite }: { band: ExpectedLossBand; canWrite: boolean }) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    min_pct: String(band.min_pct),
    max_pct: String(band.max_pct),
  })
  const save = useSave(() => saveExpectedLossBand(band.id, form), ['standards', 'loss-bands'])

  return (
    <tr className="border-b-(length:--rule) border-border-soft">
      <td className="px-3 py-1.5">{t(`process.${band.process_type}`)}</td>
      <td className="px-3 py-1.5">
        {/* '*' is the band that applies whatever the rust condition. Rendered as
            words: a clerk should not have to know the wildcard. */}
        {band.condition_key === '*'
          ? t('standards.anyCondition')
          : t(`rustCondition.${band.condition_key}`, { defaultValue: band.condition_key })}
      </td>
      <td className="px-3 py-1.5 text-end">
        <CellNum
          value={form.min_pct}
          disabled={!canWrite}
          onChange={(v) => {
            setForm((f) => ({ ...f, min_pct: v }))
          }}
        />
      </td>
      <td className="px-3 py-1.5 text-end">
        <CellNum
          value={form.max_pct}
          disabled={!canWrite}
          onChange={(v) => {
            setForm((f) => ({ ...f, max_pct: v }))
          }}
        />
      </td>
      <td className="px-3 py-1.5 text-end">
        <RowSave canWrite={canWrite} save={save} />
      </td>
    </tr>
  )
}

// ---------------------------------------------------------------------------
// 3. Edge trim
// ---------------------------------------------------------------------------

function EdgeTrimPanel({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['standards', 'process-settings'],
    queryFn: fetchProcessSettings,
    staleTime: 30_000,
  })

  const rows = query.data ?? []

  return (
    <Panel
      title={t('standards.edgeTrim')}
      description={t('standards.edgeTrimHint')}
      query={query}
      isEmpty={rows.length === 0}
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr className="border-b-(length:--rule) border-border">
            <Th>{t('standards.process')}</Th>
            <Th end>{t('standards.edgeTrimMm')}</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row: ProcessSetting) => (
            <EdgeTrimRow key={row.process_type} row={row} canWrite={canWrite} />
          ))}
        </tbody>
      </table>
    </Panel>
  )
}

function EdgeTrimRow({ row, canWrite }: { row: ProcessSetting; canWrite: boolean }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(String(row.edge_trim_mm))
  const save = useSave(
    () => saveEdgeTrim(row.process_type, value),
    ['standards', 'process-settings']
  )

  return (
    <tr className="border-b-(length:--rule) border-border-soft">
      <td className="px-3 py-1.5">{t(`process.${row.process_type}`)}</td>
      <td className="px-3 py-1.5 text-end">
        <CellNum value={value} disabled={!canWrite} onChange={setValue} />
      </td>
      <td className="px-3 py-1.5 text-end">
        <RowSave canWrite={canWrite} save={save} />
      </td>
    </tr>
  )
}

// ---------------------------------------------------------------------------
// 4. Per machine
// ---------------------------------------------------------------------------

function MachinePanel({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['standards', 'machines'],
    queryFn: fetchMachineStandards,
    staleTime: 30_000,
  })

  const rows = query.data ?? []

  return (
    <Panel
      title={t('standards.perMachine')}
      description={t('standards.perMachineHint')}
      query={query}
      isEmpty={rows.length === 0}
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr className="border-b-(length:--rule) border-border">
            <Th>{t('standards.machine')}</Th>
            <Th end>{t('standards.electricityUnits')}</Th>
            <Th>{t('standards.basis')}</Th>
            <Th end>{t('standards.workers')}</Th>
            <Th end>{t('standards.runningCost')}</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {rows.map((machine: MachineStandard) => (
            <MachineRow key={machine.id} machine={machine} canWrite={canWrite} />
          ))}
        </tbody>
      </table>
    </Panel>
  )
}

function MachineRow({ machine, canWrite }: { machine: MachineStandard; canWrite: boolean }) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    electricity_basis: machine.electricity_basis ?? '',
    electricity_units: machine.electricity_units === null ? '' : String(machine.electricity_units),
    worker_count: machine.worker_count === null ? '' : String(machine.worker_count),
    running_cost_per_hour:
      machine.running_cost_per_hour === null ? '' : String(machine.running_cost_per_hour),
  })
  const save = useSave(() => saveMachineStandard(machine.id, form), ['standards', 'machines'])

  return (
    <tr className="border-b-(length:--rule) border-border-soft">
      <td className="px-3 py-1.5">
        <span data-numeric className="font-mono font-semibold">
          {machine.code}
        </span>
        <span className="ms-2 text-caption text-ink-3">{t(`process.${machine.process_type}`)}</span>
      </td>
      <td className="px-3 py-1.5 text-end">
        <CellNum
          value={form.electricity_units}
          disabled={!canWrite}
          onChange={(v) => {
            setForm((f) => ({ ...f, electricity_units: v }))
          }}
        />
      </td>
      <td className="px-3 py-1.5">
        <select
          value={form.electricity_basis}
          disabled={!canWrite}
          onChange={(e) => {
            setForm((f) => ({ ...f, electricity_basis: e.target.value }))
          }}
          className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-2 text-body disabled:opacity-60"
        >
          {/* The empty option is "not recorded", and it clears the figure with
              it — the database refuses a basis without a number and a number
              without a basis. */}
          <option value="">{t('standards.notRecorded')}</option>
          <option value="per_hour">{t('standards.perHour')}</option>
          <option value="per_tonne">{t('standards.perTonne')}</option>
        </select>
      </td>
      <td className="px-3 py-1.5 text-end">
        <CellNum
          value={form.worker_count}
          disabled={!canWrite}
          onChange={(v) => {
            setForm((f) => ({ ...f, worker_count: v }))
          }}
        />
      </td>
      <td className="px-3 py-1.5 text-end">
        <CellNum
          value={form.running_cost_per_hour}
          disabled={!canWrite}
          onChange={(v) => {
            setForm((f) => ({ ...f, running_cost_per_hour: v }))
          }}
        />
      </td>
      <td className="px-3 py-1.5 text-end">
        <RowSave canWrite={canWrite} save={save} />
      </td>
    </tr>
  )
}

// ---------------------------------------------------------------------------
// 5. Labour
// ---------------------------------------------------------------------------

function LabourPanel({ canWrite, plantId }: { canWrite: boolean; plantId: string | null }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ['standards', 'labour'],
    queryFn: fetchLabourRoles,
    staleTime: 30_000,
  })
  const [adding, setAdding] = useState(false)

  const rows = query.data ?? []

  return (
    <Panel
      title={t('standards.labour')}
      description={t('standards.labourHint')}
      query={query}
      isEmpty={false}
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr className="border-b-(length:--rule) border-border">
            <Th>{t('standards.roleCode')}</Th>
            <Th>{t('standards.roleName')}</Th>
            <Th end>{t('standards.monthlySalary')}</Th>
            <Th end>{t('masterData.status')}</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && !adding && (
            <tr>
              <td colSpan={5} className="px-3 py-2 text-ink-2">
                {t('standards.noRoles')}
              </td>
            </tr>
          )}
          {rows.map((row: LabourRole) => (
            <LabourRow key={row.id} row={row} canWrite={canWrite} plantId={plantId} />
          ))}
          {adding && (
            <LabourRow
              canWrite={canWrite}
              plantId={plantId}
              onDone={() => {
                setAdding(false)
                void qc.invalidateQueries({ queryKey: ['standards', 'labour'] })
              }}
            />
          )}
        </tbody>
      </table>

      {canWrite && !adding && (
        <button
          type="button"
          data-slot="button"
          onClick={() => {
            setAdding(true)
          }}
          className="mt-3 min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-4 text-body"
        >
          {t('standards.addRole')}
        </button>
      )}
    </Panel>
  )
}

function LabourRow({
  row,
  canWrite,
  plantId,
  onDone,
}: {
  row?: LabourRole
  canWrite: boolean
  plantId: string | null
  onDone?: () => void
}) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    code: row?.code ?? '',
    name_en: row?.name_en ?? '',
    name_ur: row?.name_ur ?? '',
    monthly_salary: row?.monthly_salary == null ? '' : String(row.monthly_salary),
  })

  const save = useSave(async () => {
    await saveLabourRole({ ...(row !== undefined && { id: row.id }), ...form }, plantId)
    onDone?.()
  }, ['standards', 'labour'])
  const retire = useSave(
    () => setLabourRoleActive(row?.id ?? '', !(row?.is_active ?? true)),
    ['standards', 'labour']
  )

  const active = row?.is_active ?? true

  return (
    <tr className={cn('border-b-(length:--rule) border-border-soft', !active && 'text-ink-3')}>
      <td className="px-3 py-1.5">
        <CellText
          value={form.code}
          disabled={!canWrite}
          onChange={(v) => {
            setForm((f) => ({ ...f, code: v }))
          }}
          mono
        />
      </td>
      <td className="px-3 py-1.5">
        <div className="flex gap-2">
          <CellText
            value={form.name_en}
            disabled={!canWrite}
            onChange={(v) => {
              setForm((f) => ({ ...f, name_en: v }))
            }}
          />
          {/* §8 principle 4: Urdu is not an afterthought. The column is NOT NULL
              in the database, so the form asks for it rather than letting the
              save fail. */}
          <CellText
            value={form.name_ur}
            disabled={!canWrite}
            onChange={(v) => {
              setForm((f) => ({ ...f, name_ur: v }))
            }}
            rtl
          />
        </div>
      </td>
      <td className="px-3 py-1.5 text-end">
        <CellNum
          value={form.monthly_salary}
          disabled={!canWrite}
          onChange={(v) => {
            setForm((f) => ({ ...f, monthly_salary: v }))
          }}
        />
      </td>
      <td className="px-3 py-1.5 text-end">
        {row === undefined ? (
          <span className="text-caption text-ink-3">{t('standards.newRole')}</span>
        ) : (
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-caption font-semibold',
              active ? 'bg-ok-surface text-ok' : 'bg-surface text-ink-3'
            )}
          >
            {active ? t('masterData.active') : t('masterData.retired')}
          </span>
        )}
      </td>
      <td className="px-3 py-1.5 text-end">
        <div className="inline-flex items-center gap-2">
          <RowSave canWrite={canWrite} save={save} />
          {canWrite && row !== undefined && (
            <button
              type="button"
              data-slot="button"
              disabled={retire.pending}
              onClick={retire.run}
              className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-3 text-body"
            >
              {active ? t('masterData.retire') : t('masterData.restore')}
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

// ---------------------------------------------------------------------------
// 6. Shifts — read-only, and the reason is on the screen
// ---------------------------------------------------------------------------

function ShiftPanel() {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: ['standards', 'shifts'],
    queryFn: fetchShiftHours,
    staleTime: 30_000,
  })

  const rows = query.data ?? []

  return (
    <Panel
      title={t('standards.shifts')}
      description={t('standards.shiftsHint')}
      query={query}
      isEmpty={rows.length === 0}
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr className="border-b-(length:--rule) border-border">
            <Th>{t('standards.shift')}</Th>
            <Th>{t('standards.startTime')}</Th>
            <Th>{t('standards.endTime')}</Th>
            <Th end>{t('standards.hours')}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((shift: ShiftHours) => (
            <tr key={shift.shift_id} className="border-b-(length:--rule) border-border-soft">
              <td className="px-3 py-1.5">
                <span data-numeric className="font-mono font-semibold">
                  {shift.code}
                </span>
                <span className="ms-2 text-caption text-ink-3">{shift.name_en}</span>
              </td>
              <td data-numeric className="px-3 py-1.5 font-mono">
                {shift.start_time}
              </td>
              <td data-numeric className="px-3 py-1.5 font-mono">
                {shift.end_time}
                {shift.crosses_midnight && (
                  <span className="ms-2 text-caption text-ink-3">{t('standards.nextDay')}</span>
                )}
              </td>
              <td data-numeric className="px-3 py-1.5 text-end tabular-nums font-semibold">
                {shift.hours === null ? '—' : Number(shift.hours).toFixed(2)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  )
}

// ---------------------------------------------------------------------------

function Th({ children, end = false }: { children?: React.ReactNode; end?: boolean }) {
  return (
    <th
      className={cn(
        'px-3 py-2 text-label font-bold uppercase tracking-[0.06em] text-ink-2',
        end ? 'text-end' : 'text-start'
      )}
    >
      {children}
    </th>
  )
}

function CellNum({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  disabled: boolean
}) {
  return (
    <input
      type="number"
      step="any"
      dir="ltr"
      inputMode="decimal"
      value={value}
      disabled={disabled}
      onChange={(e) => {
        onChange(e.target.value)
      }}
      className="min-h-(--size-touch-office) w-24 rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-2 text-end font-mono text-body tabular-nums disabled:border-transparent disabled:bg-transparent disabled:opacity-100"
    />
  )
}

function CellText({
  value,
  onChange,
  disabled,
  mono = false,
  rtl = false,
}: {
  value: string
  onChange: (v: string) => void
  disabled: boolean
  mono?: boolean
  rtl?: boolean
}) {
  return (
    <input
      type="text"
      dir={rtl ? 'rtl' : 'ltr'}
      value={value}
      disabled={disabled}
      onChange={(e) => {
        onChange(e.target.value)
      }}
      className={cn(
        'min-h-(--size-touch-office) w-full min-w-24 rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-2 text-body disabled:border-transparent disabled:bg-transparent disabled:opacity-100',
        mono && 'font-mono'
      )}
    />
  )
}

function RowSave({
  canWrite,
  save,
}: {
  canWrite: boolean
  save: { pending: boolean; error: string | null; run: () => void }
}) {
  const { t } = useTranslation()
  if (!canWrite) return null
  return (
    <span className="inline-flex items-center gap-2">
      {save.error !== null && (
        <span role="alert" className="text-caption font-semibold text-danger">
          {save.error}
        </span>
      )}
      <button
        type="button"
        data-slot="button"
        disabled={save.pending}
        onClick={save.run}
        className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-3 text-body disabled:opacity-50"
      >
        {save.pending ? '…' : t('common.save')}
      </button>
    </span>
  )
}
