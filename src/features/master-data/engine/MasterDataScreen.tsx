import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { MasterDataConfig, MasterDataField } from '@/features/master-data/engine/types'
import {
  useMasterList,
  useSaveMasterRow,
  useSetActive,
  type MasterRow,
} from '@/features/master-data/hooks/use-master-data'
import { useCurrentRole } from '@/shared/lib/use-current-role'
import { cn } from '@/shared/lib/utils'

/**
 * The generic master-data screen: a table, and a drawer to edit one row.
 *
 * Renders whatever config it is handed. Nothing in this file knows what a
 * supplier is — DP-01 M05 adds six more entities and must not need to touch it.
 *
 * OFFICE DENSITY, not operator. A clerk needs forty rows of a list on screen;
 * this is the audience the 36px target and the compact type scale exist for,
 * and `data-density="office"` on the shell selects both. Operator spacing here
 * would put six suppliers on a laptop screen.
 */

/**
 * A cell's value as text.
 *
 * Only strings and numbers render. Anything else — a nested object from a join,
 * a jsonb column — returns '' and shows as an em dash rather than
 * "[object Object]" on a clerk's screen. If an entity ever needs a structured
 * column displayed, that is a new `FieldKind` in the engine, not a stringify
 * here.
 */
function readString(row: MasterRow, key: string): string {
  const value = row[key]
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

export function MasterDataScreen({ config }: { config: MasterDataConfig }) {
  const { t } = useTranslation()
  const { role, plantId, loading: roleLoading } = useCurrentRole()
  const list = useMasterList(config)
  const save = useSaveMasterRow(config)
  const setActive = useSetActive(config)

  /** null = closed, {} = creating, row = editing. */
  const [editing, setEditing] = useState<MasterRow | Record<string, never> | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const listed = config.fields.filter((f) => f.inList)
  const canWrite = !roleLoading && role !== null && role === 'office'

  function openCreate(): void {
    setValues(Object.fromEntries(config.fields.map((f) => [f.key, ''])))
    setFormError(null)
    setEditing({})
  }

  function openEdit(row: MasterRow): void {
    setValues(Object.fromEntries(config.fields.map((f) => [f.key, readString(row, f.key)])))
    setFormError(null)
    setEditing(row)
  }

  const editingId = editing !== null && 'id' in editing ? editing.id : undefined

  async function submit(): Promise<void> {
    const missing = config.fields.find((f) => f.required === true && values[f.key]?.trim() === '')
    if (missing !== undefined) {
      setFormError(t('masterData.requiredMissing', { field: t(missing.labelKey) }))
      return
    }
    setFormError(null)
    try {
      await save.mutateAsync({
        ...(editingId !== undefined && { id: editingId }),
        // Empty becomes NULL, never ''. The not-blank checks in 0042 refuse '',
        // and "nobody recorded one" is a fact NULL already carries.
        values: Object.fromEntries(
          config.fields.map((f) => [f.key, values[f.key]?.trim() === '' ? null : (values[f.key] ?? null)])
        ),
        plantId,
      })
      setEditing(null)
    } catch (e: unknown) {
      setFormError(e instanceof Error ? e.message : t('common.error'))
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-h1 font-bold text-ink">{t(config.titleKey)}</h1>
          <p className="mt-1 text-body text-ink-2">{t(config.straplineKey)}</p>
        </div>
        {canWrite && (
          <button
            type="button"
            data-slot="button"
            onClick={openCreate}
            className="min-h-(--size-touch-office) rounded-(--radius-control) bg-primary px-5 text-body font-bold text-primary-fg"
          >
            {t(config.addLabelKey)}
          </button>
        )}
      </div>

      {/* Reading is allowed for every staff role; writing is the office's. Said
          up front rather than after a failed save — the same lesson as Goods In,
          where a supervisor filled in a whole form to be handed a raw policy
          string. */}
      {!roleLoading && role !== null && role !== 'office' && (
        <p
          role="status"
          className="mt-4 rounded-(--radius-card) border-(length:--rule) border-warn-border bg-warn-surface px-4 py-3 text-body text-warn-ink"
        >
          {t('masterData.readOnly', { role: t(`role.${role}`) })}
        </p>
      )}

      <div className="mt-6">
        {list.isLoading ? (
          <p className="text-body text-ink-2">{t('common.loading')}</p>
        ) : list.isError ? (
          /* NOT "no suppliers". A failed query that renders as an empty list
             tells a clerk this plant has none on file, and they act on it — by
             adding one that already exists, which the unique constraint then
             rejects for reasons they cannot see. */
          <div
            role="alert"
            className="rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-4"
          >
            <p className="text-body font-semibold text-danger">{t('masterData.loadFailed')}</p>
            <p dir="ltr" className="mt-1 text-caption text-danger">
              {list.error instanceof Error ? list.error.message : ''}
            </p>
            <button
              type="button"
              data-slot="button"
              onClick={() => void list.refetch()}
              className="mt-3 min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-4 text-body"
            >
              {t('common.retry')}
            </button>
          </div>
        ) : (list.data ?? []).length === 0 ? (
          <p className="text-body text-ink-2">{t('masterData.empty')}</p>
        ) : (
          <table className="w-full border-collapse text-body">
            <thead>
              <tr className="border-b-(length:--rule) border-border text-start">
                {listed.map((f) => (
                  <th
                    key={f.key}
                    className="px-3 py-2 text-start text-label font-bold uppercase tracking-[0.06em] text-ink-2"
                  >
                    {t(f.labelKey)}
                  </th>
                ))}
                <th className="px-3 py-2 text-end text-label font-bold uppercase tracking-[0.06em] text-ink-2">
                  {t('masterData.status')}
                </th>
              </tr>
            </thead>
            <tbody>
              {(list.data ?? []).map((row) => {
                const active = row[config.activeField] === true
                return (
                  <tr
                    key={row.id}
                    className={cn(
                      'border-b-(length:--rule) border-border-soft',
                      !active && 'text-ink-3'
                    )}
                  >
                    {listed.map((f) => (
                      <td key={f.key} className="px-3 py-2 align-top">
                        {/* An em dash, never a blank cell. A blank reads as a
                            rendering fault; a dash reads as "not recorded". */}
                        <span
                          {...(f.mono === true ? { 'data-numeric': true, dir: 'ltr' } : {})}
                          className={cn(f.mono === true && 'font-mono')}
                        >
                          {readString(row, f.key) === '' ? '—' : readString(row, f.key)}
                        </span>
                      </td>
                    ))}
                    <td className="px-3 py-2 text-end align-top">
                      <div className="inline-flex items-center gap-2">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-caption font-semibold',
                            active ? 'bg-ok-surface text-ok' : 'bg-surface text-ink-3'
                          )}
                        >
                          {active ? t('masterData.active') : t('masterData.retired')}
                        </span>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              data-slot="button"
                              onClick={() => {
                                openEdit(row)
                              }}
                              className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-3 text-body"
                            >
                              {t('masterData.edit')}
                            </button>
                            {/* Retire / restore. There is no delete button in
                                this engine and there must not be one: every key
                                into master data is ON DELETE RESTRICT because
                                production history references it. */}
                            <button
                              type="button"
                              data-slot="button"
                              onClick={() => {
                                const name = readString(row, config.nameField)
                                const message = active
                                  ? t('masterData.confirmRetire', { name })
                                  : t('masterData.confirmRestore', { name })
                                if (!window.confirm(message)) return
                                setActive.mutate({ id: row.id, active: !active })
                              }}
                              className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-3 text-body"
                            >
                              {active ? t('masterData.retire') : t('masterData.restore')}
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {editing !== null && (
        <Drawer
          config={config}
          values={values}
          onChange={(key, value) => {
            setValues((v) => ({ ...v, [key]: value }))
          }}
          onClose={() => {
            setEditing(null)
          }}
          onSubmit={() => void submit()}
          busy={save.isPending}
          error={formError}
          heading={
            editingId === undefined
              ? t(config.addLabelKey)
              : t('masterData.editing', { name: readString(editing as MasterRow, config.nameField) })
          }
        />
      )}
    </div>
  )
}

/** The edit surface. A panel, not a modal over a modal. */
function Drawer({
  config,
  values,
  onChange,
  onClose,
  onSubmit,
  busy,
  error,
  heading,
}: {
  config: MasterDataConfig
  values: Record<string, string>
  onChange: (key: string, value: string) => void
  onClose: () => void
  onSubmit: () => void
  busy: boolean
  error: string | null
  heading: string
}) {
  const { t } = useTranslation()

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-chrome/40">
      <div
        role="dialog"
        aria-label={heading}
        className="flex h-full w-full max-w-md flex-col overflow-y-auto border-s-(length:--rule) border-border bg-bg p-6"
      >
        <h2 className="text-h2 font-bold text-ink">{heading}</h2>

        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            onSubmit()
          }}
        >
          {config.fields.map((f) => (
            <Field
              key={f.key}
              field={f}
              value={values[f.key] ?? ''}
              onChange={(v) => {
                onChange(f.key, v)
              }}
            />
          ))}

          {error !== null && (
            <p role="alert" className="text-body font-semibold text-danger">
              {error}
            </p>
          )}

          <div className="mt-2 flex gap-3">
            <button
              type="submit"
              data-slot="button"
              disabled={busy}
              className="min-h-(--size-touch-office) rounded-(--radius-control) bg-primary px-5 text-body font-bold text-primary-fg disabled:opacity-50"
            >
              {busy ? t('common.loading') : t('common.save')}
            </button>
            <button
              type="button"
              data-slot="button"
              onClick={onClose}
              className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-5 text-body"
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function Field({
  field,
  value,
  onChange,
}: {
  field: MasterDataField
  value: string
  onChange: (v: string) => void
}) {
  const { t } = useTranslation()
  const shared = {
    value,
    onChange: (e: { target: { value: string } }) => {
      onChange(e.target.value)
    },
    className: cn(
      'min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-3 text-body',
      field.mono === true && 'font-mono'
    ),
  }

  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-label font-bold uppercase tracking-[0.06em] text-ink-2">
        {t(field.labelKey)}
        {field.required === true && <span className="text-danger"> *</span>}
      </span>
      {field.kind === 'multiline' ? (
        <textarea {...shared} rows={3} className={cn(shared.className, 'py-2')} />
      ) : (
        <input {...shared} dir="ltr" {...(field.kind === 'tel' ? { inputMode: 'tel' as const } : {})} />
      )}
      {field.hintKey !== undefined && (
        <span className="text-caption text-ink-3">{t(field.hintKey)}</span>
      )}
    </label>
  )
}
