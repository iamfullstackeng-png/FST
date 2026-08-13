import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DerivedPreview } from '@/features/master-data/DerivedPreview'
import {
  usePipeSkus,
  usePipeSkuVersions,
  useSetProduced,
  useVersionSku,
  useWallGauges,
  type PipeSku,
} from '@/features/master-data/hooks/use-pipe-skus'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { SignInGate } from '@/shared/ui/sign-in-gate'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'

/**
 * Pipe SKU master. DP-01 M06.
 *
 * Office density — §8: "these users need information density, not touch
 * targets. Do not apply operator spacing to office screens." 136 rows means
 * seeing many at once matters more than a large hit area.
 */

function num(v: string): number | null {
  if (v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function PipeSkuPage() {
  // Signed out and "no SKUs" are different screens. Without this the page
  // rendered "0 current SKUs" over a database holding 136.
  return (
    <SignInGate suggestedEmail="office@foreststeel.local">
      <PipeSkuTable />
    </SignInGate>
  )
}

function PipeSkuTable() {
  const { t } = useTranslation()
  const skus = usePipeSkus()
  const gauges = useWallGauges()
  const setProduced = useSetProduced()
  const versionSku = useVersionSku()

  const [search, setSearch] = useState('')
  const [producedOnly, setProducedOnly] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<PipeSku | null>(null)
  const [detailCode, setDetailCode] = useState<string | null>(null)

  const versions = usePipeSkuVersions(detailCode)

  const rows = useMemo(() => {
    const all = skus.data ?? []
    const q = search.trim().toLowerCase()
    return all.filter((s) => {
      if (producedOnly && !s.is_produced) return false
      if (q === '') return true
      return (
        s.code.toLowerCase().includes(q) ||
        (s.size_label_mm ?? '').toLowerCase().includes(q) ||
        (s.size_label_inch ?? '').toLowerCase().includes(q)
      )
    })
  }, [skus.data, search, producedOnly])

  const allShown = rows.length > 0 && rows.every((r) => selected.has(r.id))

  function toggleAll(): void {
    setSelected(allShown ? new Set() : new Set(rows.map((r) => r.id)))
  }

  function toggleOne(id: string): void {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function applyProduced(isProduced: boolean): Promise<void> {
    const ids = [...selected]
    try {
      await setProduced.mutateAsync({ ids, isProduced })
      toast.success(`${ids.length} ${t('sku.updated')}`)
      setSelected(new Set())
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  return (
    <div data-density="office" className="mx-auto max-w-6xl px-6 py-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-(length:--text-h1) font-semibold text-ink">{t('sku.title')}</h1>
          {/*
            THE COUNT IS A CLAIM ABOUT THE DATABASE, so it is only made when the
            database actually answered.

            This line used to read `skus.data?.length ?? 0` and rendered
            "0 current SKUs · 0 Produced" over a database holding 136 -- the
            fetch had 401'd and the `?? 0` turned "we do not know" into a
            confident, wrong number, on the first screen the client sees.

            A count drawn from an array that never arrived is not a count. While
            loading it says loading; if the fetch failed it says so and offers a
            retry. Neither ever renders as a zero.
          */}
          {skus.isLoading && (
            <p className="text-(length:--text-body) text-ink-2">{t('common.loading')}</p>
          )}
          {skus.isError && (
            <p role="alert" className="text-(length:--text-body) font-medium text-danger">
              {t('sku.countUnavailable')}
            </p>
          )}
          {!skus.isLoading && !skus.isError && skus.data !== undefined && (
            <p className="text-(length:--text-body) text-ink-2">
              <span data-numeric>{skus.data.length}</span> {t('sku.currentSkus')} ·{' '}
              <span data-numeric>{skus.data.filter((s) => s.is_produced).length}</span>{' '}
              {t('sku.produced')}
            </p>
          )}
        </div>
        <div className="flex items-end gap-2">
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
            }}
            placeholder={t('common.search')}
            className="w-56"
          />
          <Button
            variant={producedOnly ? 'default' : 'outline'}
            onClick={() => {
              setProducedOnly((v) => !v)
            }}
          >
            {t('sku.producedOnly')}
          </Button>
        </div>
      </header>

      {/* Bulk toggle. DP-01 M06: the client prunes 136 rows in one sitting. */}
      {selected.size > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-(--radius-card) border border-primary bg-surface px-4 py-3">
          <span className="text-(length:--text-body) font-medium">
            <span data-numeric>{selected.size}</span> {t('sku.selected')}
          </span>
          <Button
            onClick={() => {
              void applyProduced(true)
            }}
            disabled={setProduced.isPending}
          >
            {t('sku.markProduced')}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              void applyProduced(false)
            }}
            disabled={setProduced.isPending}
          >
            {t('sku.markNotProduced')}
          </Button>
          <Button
            variant="ghost"
            className="ms-auto"
            onClick={() => {
              setSelected(new Set())
            }}
          >
            {t('common.cancel')}
          </Button>
        </div>
      )}

      {skus.isLoading && <p className="mt-6 text-ink-2">{t('common.loading')}</p>}
      {skus.isError && (
        <div role="alert" className="mt-6 flex flex-col items-start gap-3">
          <p className="text-(length:--text-body) font-medium text-danger">{t('sku.loadFailed')}</p>
          <p className="text-(length:--text-body) text-ink-2">
            {skus.error instanceof Error ? skus.error.message : ''}
          </p>
          <Button variant="outline" onClick={() => void skus.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      )}
      {!skus.isLoading && !skus.isError && rows.length === 0 && (
        <p className="mt-6 rounded-(--radius-card) border border-border bg-surface p-6 text-center text-ink-2">
          {t('common.empty')}
        </p>
      )}

      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded-(--radius-card) border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 text-start">
                  <input
                    type="checkbox"
                    checked={allShown}
                    onChange={toggleAll}
                    aria-label={t('sku.selectAll')}
                  />
                </TableHead>
                <TableHead className="text-start">{t('sku.code')}</TableHead>
                <TableHead className="text-start">{t('sku.sizeMm')}</TableHead>
                <TableHead className="text-start">{t('sku.sizeInch')}</TableHead>
                <TableHead className="text-end">{t('sku.gauge')}</TableHead>
                <TableHead className="text-end">{t('sku.wall')}</TableHead>
                <TableHead className="text-end">{t('sku.stripWidth')}</TableHead>
                <TableHead className="text-end">{t('sku.kgPerM')}</TableHead>
                <TableHead className="text-start">{t('sku.produced')}</TableHead>
                <TableHead className="text-end">v</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow
                  key={s.id}
                  onClick={() => {
                    setEditing(s)
                    setDetailCode(s.code)
                  }}
                  className="cursor-pointer"
                >
                  <TableCell
                    onClick={(e) => {
                      e.stopPropagation()
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(s.id)}
                      onChange={() => {
                        toggleOne(s.id)
                      }}
                      aria-label={s.code}
                    />
                  </TableCell>
                  <TableCell className="text-start font-medium" dir="ltr">
                    {s.code}
                  </TableCell>
                  <TableCell className="text-start" data-numeric>
                    {s.size_label_mm}
                  </TableCell>
                  {/* Trade label. Never an input — 48 mm is sold as "2 inch". */}
                  <TableCell className="text-start text-ink-2">{s.size_label_inch}</TableCell>
                  <TableCell className="text-end" data-numeric>
                    {s.gauge_code}
                  </TableCell>
                  <TableCell className="text-end" data-numeric>
                    {Number(s.wall_mm).toFixed(3)}
                  </TableCell>
                  <TableCell className="text-end" data-numeric>
                    {Number(s.strip_width_mm).toFixed(2)}
                  </TableCell>
                  <TableCell className="text-end" data-numeric>
                    {Number(s.kg_per_m).toFixed(4)}
                  </TableCell>
                  <TableCell className="text-start">
                    {s.is_produced ? (
                      <Badge>{t('sku.yes')}</Badge>
                    ) : (
                      <Badge variant="outline">{t('sku.no')}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-end" data-numeric>
                    {s.version}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {editing !== null && (
        <SkuEditor
          sku={editing}
          gauges={(gauges.data ?? []).map((g) => ({ code: g.code, wallMm: Number(g.wall_mm) }))}
          versions={versions.data ?? []}
          pending={versionSku.isPending}
          onClose={() => {
            setEditing(null)
            setDetailCode(null)
          }}
          onSave={async (input) => {
            try {
              await versionSku.mutateAsync({ skuId: editing.id, ...input })
              toast.success(t('sku.versionCreated'))
              setEditing(null)
              setDetailCode(null)
            } catch (e: unknown) {
              toast.error(e instanceof Error ? e.message : t('common.error'))
            }
          }}
        />
      )}
    </div>
  )
}

interface EditorInput {
  odMm: number | null
  sideAMm: number | null
  sideBMm: number | null
  wallMm: number | null
  gaugeCode: string | null
}

function SkuEditor({
  sku,
  gauges,
  versions,
  pending,
  onClose,
  onSave,
}: {
  sku: PipeSku
  gauges: { code: string; wallMm: number }[]
  versions: PipeSku[]
  pending: boolean
  onClose: () => void
  onSave: (input: EditorInput) => Promise<void>
}) {
  const { t } = useTranslation()
  const [od, setOd] = useState(sku.od_mm === null ? '' : String(sku.od_mm))
  const [a, setA] = useState(sku.side_a_mm === null ? '' : String(sku.side_a_mm))
  const [b, setB] = useState(sku.side_b_mm === null ? '' : String(sku.side_b_mm))
  const [gauge, setGauge] = useState(sku.gauge_code ?? '')

  // Wall follows the gauge selection. The gauge is a label; wall_mm is what
  // every formula reads, so the two must never be edited independently here.
  const wall = gauges.find((g) => g.code === gauge)?.wallMm ?? Number(sku.wall_mm)

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/20" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-lg flex-col gap-4 overflow-y-auto border-s border-border bg-bg p-6"
        onClick={(e) => {
          e.stopPropagation()
        }}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-(length:--text-h2) font-semibold" dir="ltr">
              {sku.code}
            </h2>
            <p className="text-(length:--text-body) text-ink-2">
              {sku.size_label_mm} · {sku.size_label_inch} · v{sku.version}
            </p>
          </div>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {sku.shape === 'round' ? (
            <label className="flex flex-col gap-1">
              <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
                {t('sku.od')}
              </span>
              <Input
                value={od}
                onChange={(e) => {
                  setOd(e.target.value)
                }}
                inputMode="decimal"
              />
            </label>
          ) : (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
                  {t('sku.sideA')}
                </span>
                <Input
                  value={a}
                  onChange={(e) => {
                    setA(e.target.value)
                  }}
                  inputMode="decimal"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
                  {t('sku.sideB')}
                </span>
                <Input
                  value={b}
                  onChange={(e) => {
                    setB(e.target.value)
                  }}
                  inputMode="decimal"
                />
              </label>
            </>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
              {t('sku.gauge')}
            </span>
            <select
              data-slot="select-trigger"
              value={gauge}
              onChange={(e) => {
                setGauge(e.target.value)
              }}
              className="rounded-(--radius-control) border border-border bg-surface px-3"
            >
              {gauges.map((g) => (
                <option key={g.code} value={g.code}>
                  {g.code}G · {g.wallMm.toFixed(3)} mm
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* The screen where a data-entry error becomes visible. */}
        <DerivedPreview
          shape={sku.shape}
          odMm={num(od)}
          sideAMm={num(a)}
          sideBMm={num(b)}
          wallMm={wall}
          cutLengthM={Number(sku.cut_length_m)}
          labels={{
            stripWidth: t('sku.stripWidth'),
            kgPerM: t('sku.kgPerM'),
            // The SKU's OWN frozen cut length, not a literal. The label read
            // "Per 6.096 m piece" for every SKU, which was true of all of them
            // and would silently stay on screen if item 9's standard ever
            // changed and a new SKU were created at a different length.
            perPiece: t('sku.perPiece', { length: Number(sku.cut_length_m) }),
            incomplete: t('sku.incomplete'),
          }}
        />

        <Button
          disabled={pending}
          onClick={() => {
            void onSave({
              odMm: num(od),
              sideAMm: num(a),
              sideBMm: num(b),
              wallMm: wall,
              gaugeCode: gauge === '' ? null : gauge,
            })
          }}
        >
          {t('sku.saveAsNewVersion')}
        </Button>
        <p className="text-(length:--text-caption) text-ink-2">{t('sku.versionNote')}</p>

        <section className="mt-2 border-t border-border pt-4">
          <h3 className="text-(length:--text-h2) font-semibold">{t('sku.versionHistory')}</h3>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-end">v</TableHead>
                <TableHead className="text-end">{t('sku.wall')}</TableHead>
                <TableHead className="text-end">{t('sku.stripWidth')}</TableHead>
                <TableHead className="text-end">{t('sku.kgPerM')}</TableHead>
                <TableHead className="text-start">{t('sku.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {versions.map((v) => (
                <TableRow key={v.id}>
                  <TableCell className="text-end" data-numeric>
                    {v.version}
                  </TableCell>
                  <TableCell className="text-end" data-numeric>
                    {Number(v.wall_mm).toFixed(3)}
                  </TableCell>
                  <TableCell className="text-end" data-numeric>
                    {Number(v.strip_width_mm).toFixed(2)}
                  </TableCell>
                  <TableCell className="text-end" data-numeric>
                    {Number(v.kg_per_m).toFixed(4)}
                  </TableCell>
                  <TableCell className="text-start">
                    {v.is_current ? (
                      <Badge>{t('sku.current')}</Badge>
                    ) : (
                      <Badge variant="outline">{t('sku.retired')}</Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      </aside>
    </div>
  )
}
