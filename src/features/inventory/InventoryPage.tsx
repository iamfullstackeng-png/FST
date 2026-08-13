import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import {
  fetchStockBySku,
  fetchStockEntries,
  fetchStockMovement,
  type StockBySku,
  type StockEntry,
  type StockMovement,
} from '@/features/inventory/api'
import { cn } from '@/shared/lib/utils'

/**
 * Item 7 — finished pipe: what is on hand, and what moved.
 *
 * ---------------------------------------------------------------------------
 * TWO QUESTIONS, TWO VIEWS, ONE SCREEN
 * ---------------------------------------------------------------------------
 *
 *   Current stock    what is in the yard right now, by product
 *   Movement         what came in and what went out, over a range
 *
 * They are tabs rather than two routes because a clerk asking the first almost
 * always asks the second next, and because both are the same table of the same
 * products — splitting them would mean two screens to keep looking alike.
 *
 * OFFICE DENSITY. 36px rows, information first (SYSTEM_DESIGN §8: "those users
 * need information density, not touch targets"). This is a laptop screen for
 * someone taking an order, not a wall tablet.
 *
 * ---------------------------------------------------------------------------
 * EVERY ENTRY TRACES BACK TO ITS COIL
 * ---------------------------------------------------------------------------
 *
 * That is the module's reason to exist, so it is not hidden behind a report.
 * Expanding a SKU lists its bundles, and every bundle names the coil and the
 * heat number it came from, each a link into item 8's journey. A bundle that
 * cannot name its coil renders an em dash and says nothing else — never a blank,
 * which reads as a rendering fault, and never a guess.
 *
 * ---------------------------------------------------------------------------
 * A FAILED LOAD NEVER RENDERS AS "NO STOCK"
 * ---------------------------------------------------------------------------
 *
 * The failure this codebase keeps hunting, and inventory is where it costs most:
 * "nothing in stock" is a sentence a clerk acts on by refusing an order. Every
 * query here throws rather than returning [], and every panel below has three
 * states — loading, failed with the message and a retry, and a genuinely empty
 * result that a query actually answered.
 */

/** Weights and counts keep Western Arabic numerals in both languages (§8 RTL). */
function num(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined) return '—'
  return Number(value).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function InventoryPage() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'stock' | 'movement'>('stock')

  return (
    <div data-density="office" className="mx-auto w-full max-w-6xl px-6 py-6">
      <h1 className="text-h1 font-bold text-ink">{t('inventory.title')}</h1>
      <p className="mt-1 text-body text-ink-2">{t('inventory.strapline')}</p>

      <div className="mt-5 flex gap-2" role="tablist">
        {(['stock', 'movement'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            data-slot="button"
            aria-selected={tab === key}
            onClick={() => {
              setTab(key)
            }}
            className={cn(
              'min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) px-4 text-body',
              tab === key
                ? 'border-primary bg-primary text-primary-fg font-bold'
                : 'border-border bg-surface text-ink-2'
            )}
          >
            {t(`inventory.tab.${key}`)}
          </button>
        ))}
      </div>

      <div className="mt-5">{tab === 'stock' ? <CurrentStock /> : <Movement />}</div>
    </div>
  )
}

/**
 * A panel that knows the difference between "nothing" and "not loaded".
 *
 * Exported so the distinction is directly testable — the same reason
 * `HistorySlot` in the lots feature is.
 */
export function DataPanel({
  loading,
  error,
  isEmpty,
  emptyLabel,
  onRetry,
  children,
}: {
  loading: boolean
  error: unknown
  isEmpty: boolean
  emptyLabel: string
  onRetry: () => void
  children: React.ReactNode
}) {
  const { t } = useTranslation()

  if (loading) return <p className="text-body text-ink-2">{t('common.loading')}</p>

  // NOT "no stock". A dropped request that renders as an empty yard tells a
  // clerk to refuse an order the plant can actually fill.
  if (error !== null && error !== undefined) {
    return (
      <div
        role="alert"
        className="rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-4"
      >
        <p className="text-body font-semibold text-danger">{t('inventory.loadFailed')}</p>
        <p dir="ltr" className="mt-1 text-caption text-danger">
          {error instanceof Error ? error.message : ''}
        </p>
        <button
          type="button"
          data-slot="button"
          onClick={onRetry}
          className="mt-3 min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-4 text-body"
        >
          {t('common.retry')}
        </button>
      </div>
    )
  }

  if (isEmpty) return <p className="text-body text-ink-2">{emptyLabel}</p>

  return <>{children}</>
}

// ---------------------------------------------------------------------------
// Current stock
// ---------------------------------------------------------------------------

function CurrentStock() {
  const { t } = useTranslation()
  const [openSku, setOpenSku] = useState<string | null>(null)

  const query = useQuery({
    queryKey: ['inventory', 'by-sku'],
    queryFn: fetchStockBySku,
    staleTime: 15_000,
  })

  const rows = query.data ?? []
  const totals = rows.reduce(
    (acc, r) => ({
      bundles: acc.bundles + Number(r.bundles),
      pieces: acc.pieces + Number(r.pieces),
      weight: acc.weight + Number(r.weight_kg ?? 0),
      length: acc.length + Number(r.total_length_m ?? 0),
    }),
    { bundles: 0, pieces: 0, weight: 0, length: 0 }
  )

  return (
    <DataPanel
      loading={query.isLoading}
      error={query.error}
      isEmpty={rows.length === 0}
      emptyLabel={t('inventory.emptyStock')}
      onRetry={() => void query.refetch()}
    >
      <table className="w-full border-collapse text-body">
        <thead>
          <tr className="border-b-(length:--rule) border-border">
            <Th>{t('inventory.sku')}</Th>
            <Th>{t('inventory.size')}</Th>
            <Th>{t('inventory.gauge')}</Th>
            <Th end>{t('inventory.bundles')}</Th>
            <Th end>{t('inventory.pieces')}</Th>
            <Th end>{t('inventory.weight')}</Th>
            <Th end>{t('inventory.length')}</Th>
            <Th end>{t('inventory.sourceCoils')}</Th>
            <Th end />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <SkuRow
              key={row.sku_id}
              row={row}
              open={openSku === row.sku_id}
              onToggle={() => {
                setOpenSku(openSku === row.sku_id ? null : row.sku_id)
              }}
            />
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-(length:--rule) border-border font-bold">
            <td className="px-3 py-2" colSpan={3}>
              {t('inventory.total')}
            </td>
            <Td end>{num(totals.bundles)}</Td>
            <Td end>{num(totals.pieces)}</Td>
            <Td end>{num(totals.weight, 3)}</Td>
            <Td end>{num(totals.length, 3)}</Td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </DataPanel>
  )
}

function SkuRow({ row, open, onToggle }: { row: StockBySku; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation()

  return (
    <>
      <tr className="border-b-(length:--rule) border-border-soft">
        <Td mono>{row.sku_code}</Td>
        <Td>{row.size_label_mm ?? '—'}</Td>
        <Td mono>{row.gauge_code ?? '—'}</Td>
        <Td end>{num(row.bundles)}</Td>
        <Td end>{num(row.pieces)}</Td>
        <Td end>{num(row.weight_kg, 3)}</Td>
        <Td end>{num(row.total_length_m, 3)}</Td>
        <Td end>{num(row.source_coils)}</Td>
        <td className="px-3 py-2 text-end">
          <button
            type="button"
            data-slot="button"
            aria-expanded={open}
            onClick={onToggle}
            className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-3 text-body"
          >
            {open ? t('inventory.hideBundles') : t('inventory.showBundles')}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={9} className="bg-surface px-3 py-3">
            <Bundles skuId={row.sku_id} />
          </td>
        </tr>
      )}
    </>
  )
}

/**
 * The bundles behind one SKU total, each naming its coil.
 *
 * Fetched when opened rather than up front: a plant with four hundred bundles
 * on hand should not load all of them to show fourteen product totals.
 */
function Bundles({ skuId }: { skuId: string }) {
  const { t } = useTranslation()

  const query = useQuery({
    queryKey: ['inventory', 'entries', skuId],
    queryFn: () => fetchStockEntries(skuId),
    staleTime: 15_000,
  })

  const rows = query.data ?? []

  return (
    <DataPanel
      loading={query.isLoading}
      error={query.error}
      isEmpty={rows.length === 0}
      emptyLabel={t('inventory.emptyBundles')}
      onRetry={() => void query.refetch()}
    >
      <table className="w-full border-collapse text-caption">
        <thead>
          <tr className="border-b-(length:--rule) border-border-soft">
            <Th>{t('inventory.bundle')}</Th>
            <Th end>{t('inventory.pieces')}</Th>
            <Th end>{t('inventory.weight')}</Th>
            <Th end>{t('inventory.length')}</Th>
            <Th>{t('inventory.producedOn')}</Th>
            <Th>{t('inventory.location')}</Th>
            <Th>{t('inventory.sourceCoil')}</Th>
            <Th>{t('inventory.heatNo')}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((entry: StockEntry) => (
            <tr key={entry.bundle_lot_id} className="border-b-(length:--rule) border-border-soft">
              <Td mono>{entry.lot_code}</Td>
              <Td end>{num(entry.piece_count)}</Td>
              <Td end>{num(entry.weight_kg, 3)}</Td>
              <Td end>{num(entry.total_length_m, 3)}</Td>
              <Td>{entry.produced_on ?? '—'}</Td>
              {/* Where it is standing: the yard position if one was recorded,
                  otherwise the machine it is at. Never invented. */}
              <Td>{entry.location ?? entry.machine_code ?? '—'}</Td>
              <td className="px-3 py-1.5">
                {/* ONE CLICK TO THE JOURNEY. This is item 8's entry point from
                    the stock side: a clerk looking at a bundle can ask where its
                    steel came from without going to another screen first. */}
                {entry.coil_lot_id === null ? (
                  <span className="text-ink-3">—</span>
                ) : (
                  <Link
                    to={`/traceability/coil/${entry.coil_lot_id}`}
                    data-numeric
                    className="font-mono text-primary underline underline-offset-2"
                  >
                    {entry.coil_lot_code ?? entry.coil_lot_id.slice(0, 8)}
                  </Link>
                )}
              </td>
              <Td mono>{entry.heat_no ?? '—'}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </DataPanel>
  )
}

// ---------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------

/** Today and thirty days back, as the default range. */
function defaultRange(): { from: string; to: string } {
  const today = new Date()
  const past = new Date(today)
  past.setDate(past.getDate() - 30)
  const iso = (d: Date): string => d.toISOString().slice(0, 10)
  return { from: iso(past), to: iso(today) }
}

function Movement() {
  const { t } = useTranslation()
  const [range, setRange] = useState(defaultRange)

  const query = useQuery({
    queryKey: ['inventory', 'movement', range.from, range.to],
    queryFn: () => fetchStockMovement(range.from, range.to),
    staleTime: 15_000,
  })

  const rows = query.data ?? []

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <RangeField
          label={t('inventory.from')}
          value={range.from}
          onChange={(from) => {
            setRange((r) => ({ ...r, from }))
          }}
        />
        <RangeField
          label={t('inventory.to')}
          value={range.to}
          onChange={(to) => {
            setRange((r) => ({ ...r, to }))
          }}
        />
      </div>

      {/* SAID ON THE SCREEN, NOT ONLY IN THE MIGRATION. Phase 1 records no
          dispatch, so "out" is a bundle that stopped being available — consumed
          or scrapped — dated by when its row last changed. Presenting that as
          "dispatched" would be a number an accountant would rely on and nobody
          could stand behind. */}
      <p className="mb-4 rounded-(--radius-card) border-(length:--rule) border-border bg-surface px-4 py-2 text-caption text-ink-2">
        {t('inventory.outMeaning')}
      </p>

      <DataPanel
        loading={query.isLoading}
        error={query.error}
        isEmpty={rows.length === 0}
        emptyLabel={t('inventory.emptyMovement')}
        onRetry={() => void query.refetch()}
      >
        <table className="w-full border-collapse text-body">
          <thead>
            <tr className="border-b-(length:--rule) border-border">
              <Th>{t('inventory.date')}</Th>
              <Th>{t('inventory.sku')}</Th>
              <Th end>{t('inventory.inPieces')}</Th>
              <Th end>{t('inventory.inWeight')}</Th>
              <Th end>{t('inventory.inLength')}</Th>
              <Th end>{t('inventory.outPieces')}</Th>
              <Th end>{t('inventory.outWeight')}</Th>
              <Th end>{t('inventory.net')}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row: StockMovement) => (
              <tr
                key={`${row.movement_date}-${row.sku_id}`}
                className="border-b-(length:--rule) border-border-soft"
              >
                <Td>{row.movement_date}</Td>
                <Td mono>{row.sku_code}</Td>
                <Td end>{num(row.in_pieces)}</Td>
                <Td end>{num(row.in_weight_kg, 3)}</Td>
                <Td end>{num(row.in_length_m, 3)}</Td>
                <Td end>{num(row.out_pieces)}</Td>
                <Td end>{num(row.out_weight_kg, 3)}</Td>
                <Td end>{num(row.net_weight_kg, 3)}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataPanel>
    </div>
  )
}

function RangeField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label font-bold uppercase tracking-[0.06em] text-ink-2">{label}</span>
      <input
        type="date"
        dir="ltr"
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
        }}
        className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border bg-bg px-3 text-body"
      />
    </label>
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

function Td({
  children,
  end = false,
  mono = false,
}: {
  children: React.ReactNode
  end?: boolean
  mono?: boolean
}) {
  return (
    <td
      {...(end || mono ? { 'data-numeric': true } : {})}
      className={cn('px-3 py-1.5', end && 'text-end tabular-nums', mono && 'font-mono')}
    >
      {children}
    </td>
  )
}
