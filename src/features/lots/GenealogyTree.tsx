import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * How far the panel opens on its own before it waits to be asked.
 *
 * Six generations because the route has six stages (SYSTEM_DESIGN §2: receipt,
 * HR cutter, pickling, rolling, slitting, pipe mill). A coil that has been all
 * the way through is exactly six deep, so anything less truncates the one story
 * this screen exists to tell.
 *
 * The NODE BUDGET is what makes that safe. Depth alone would be reckless: a real
 * coil fans out to 14 strips with five bundles each, and opening all six
 * generations of that is 300 rows and 300 queries. Whichever limit is reached
 * first stops the walk, and the remaining "+" buttons still work — the panel
 * never pretends it has shown you everything.
 */
const AUTO_EXPAND_MAX_DEPTH = 6
const AUTO_EXPAND_NODE_BUDGET = 40
import { useTranslation } from 'react-i18next'

import { fetchAncestry, fetchChildren } from './api'
import type { GenealogyRow, LotRow } from './types'

/**
 * The genealogy tree — the visual payoff of M08.
 *
 * Upward: the chain from a bundle to the coil it was cut from and the heat
 * number that coil arrived under. One call, bounded by the depth cap in
 * fn.lot_ancestry.
 *
 * Downward: LAZY, one generation per expansion. DP-01 M08: "The tree needs to
 * survive a coil that split into 8 strips that each became 40 bundles. Do not
 * render 320 nodes eagerly."
 *
 * That is not only a rendering concern. Fetching the whole subtree up front
 * would also mean the slowest screen in the system is the one a supervisor
 * opens to answer "where did this coil go" — the question this module exists
 * for. Expanding a node costs one small query against public.lot, filtered by
 * parent_lot_id, with the caller's own policies applied.
 */

interface TreeNode {
  lot: LotRow
  children: LotRow[] | null
  loading: boolean
  expanded: boolean
  error: string | null
}

function kg(value: number | null): string {
  if (value === null) return '—'
  return Number(value).toLocaleString('en', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
}

// The dark chip, not the accent. §8 (amended): the accent is for PRIMARY
// ACTIONS ONLY -- "never a heading colour, never a highlight". "This node is a
// bundle" is a type, not an action and not a status, so it gets contrast rather
// than hue. Safety orange here also competed with the one control on the screen
// that an operator is meant to press.
const typeTone: Record<string, string> = {
  coil: 'bg-surface text-ink-2',
  strip: 'bg-surface text-ink-2',
  bundle: 'bg-chrome text-chrome-fg',
}

function TypeBadge({ type }: { type: string }) {
  const { t } = useTranslation()
  return (
    <span
      className={`inline-flex items-center rounded-control px-1.5 py-0.5 text-caption font-medium ${typeTone[type] ?? 'bg-surface text-ink-2'}`}
    >
      {t(`lotType.${type}`)}
    </span>
  )
}

/**
 * Where the missing kilograms went.
 *
 * Shown against each expanded generation because that is the whole reason a
 * supervisor opens this screen. A positive number is mass that left the chain
 * between this lot and its children — trim, scale, crop — and it should be
 * matched by scrap on the job card that made the split. Anything unexplained
 * is the signal the system exists to surface (SYSTEM_DESIGN §1).
 */
function unaccountedKg(parent: LotRow, children: LotRow[]): number {
  return parent.weight_kg - children.reduce((sum, c) => sum + c.weight_kg, 0)
}

/**
 * Where the missing kilograms went.
 *
 * On its OWN line under the parent, not squeezed into the row. It is a summary
 * of the generation below it, and at 560px it collided with the measurements
 * when it shared the row -- two numbers overlapping is worse than either being
 * absent.
 */
function UnaccountedLine({
  parent,
  children,
  depth,
}: {
  parent: LotRow
  children: LotRow[]
  depth: number
}) {
  const { t } = useTranslation()
  if (children.length === 0) return null
  const missing = unaccountedKg(parent, children)
  // Below a tenth of a kilogram is rounding on a floor scale, not a finding.
  const tone = Math.abs(missing) < 0.1 ? 'text-ink-3' : missing > 0 ? 'text-warn' : 'text-danger'
  return (
    <div
      className="flex items-center gap-2 border-b border-border pb-1 text-caption"
      style={{ paddingInlineStart: `${Math.min(depth, 6) * 14 + 52}px` }}
    >
      <span className={tone} data-numeric>
        {t('lots.unaccounted', {
          kg: `${missing >= 0 ? '\u2212' : '+'}${kg(Math.abs(missing))}`,
        })}
      </span>
      <span className="text-ink-3">{t('lots.acrossChildren', { count: children.length })}</span>
    </div>
  )
}

function TreeRow({
  node,
  depth,
  selectedLotId,
  onToggle,
  onSelect,
}: {
  node: TreeNode
  depth: number
  selectedLotId: string | null
  onToggle: (lotId: string) => void
  onSelect: (lotId: string) => void
}) {
  const { t } = useTranslation()
  const isSelected = node.lot.id === selectedLotId
  // A leaf is a node we have loaded and found nothing under. Before that we do
  // not know, so the expander stays available rather than guessing.
  const isKnownLeaf = node.children !== null && node.children.length === 0

  return (
    <>
      <div
        className={`flex h-12 items-center gap-2 border-b border-border ps-2 pe-3 ${
          isSelected ? 'bg-surface' : ''
        }`}
        // Logical padding so the tree indents from the correct edge in Urdu.
        // 14px per level and capped at six: the route has six stages, and past
        // that the indent is eating the one column anyone reads -- the code.
        style={{ paddingInlineStart: `${Math.min(depth, 6) * 14 + 8}px` }}
      >
        <button
          type="button"
          onClick={() => onToggle(node.lot.id)}
          disabled={isKnownLeaf}
          aria-expanded={node.expanded}
          aria-label={node.expanded ? t('lots.collapse') : t('lots.expand')}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-border text-ink-2 disabled:border-transparent disabled:text-ink-3"
        >
          {node.loading ? '…' : isKnownLeaf ? '·' : node.expanded ? '−' : '+'}
        </button>

        {/*
          The code is the thing a supervisor reads off a tag, so it gets the
          flexible space and everything numeric is shrink-0. Without that the
          measurements squeeze the code to "COIL-2026-…" and wrap the weight
          onto a second line, which is exactly backwards.
        */}
        <button
          type="button"
          onClick={() => onSelect(node.lot.id)}
          className="flex min-w-0 flex-1 items-center gap-3 text-start"
        >
          <span className="min-w-[8.5rem] flex-1 truncate font-medium text-ink" data-numeric>
            {node.lot.lot_code}
          </span>
          <TypeBadge type={node.lot.lot_type} />
          <span
            className="w-28 shrink-0 whitespace-nowrap text-end tabular-nums text-ink-2"
            data-numeric
          >
            {kg(node.lot.weight_kg)} kg
          </span>
          {/* Width and piece count never coexist: a bundle is pipe, not strip. */}
          <span
            className="w-20 shrink-0 whitespace-nowrap text-end text-caption tabular-nums text-ink-3"
            data-numeric
          >
            {node.lot.width_mm !== null
              ? `${node.lot.width_mm.toFixed(2)} mm`
              : node.lot.piece_count !== null
                ? `${node.lot.piece_count} pcs`
                : ''}
          </span>
        </button>
      </div>

      {node.expanded && node.children !== null && (
        <UnaccountedLine parent={node.lot} children={node.children} depth={depth} />
      )}

      {node.error !== null && (
        <div className="border-b border-border px-3 py-2 text-caption text-danger">
          {node.error}
        </div>
      )}
    </>
  )
}

/**
 * Loaded genealogy is KEYED by the lot it was fetched for.
 *
 * A key that does not match the current selection reads as empty, so the tree
 * never shows the previous bundle's ancestors for a frame — and it does so
 * without three synchronous setState calls at the top of the effect, which
 * cascade a render on every selection.
 */
interface TreeState {
  key: string
  ancestry: GenealogyRow[]
  rootLot: LotRow | null
  nodes: Map<string, TreeNode>
  /**
   * Non-null when the ancestry walk did not answer.
   *
   * Without it this screen rendered "no heat number on this chain" for a
   * dropped connection -- a factual claim about physical steel, on the screen
   * whose entire purpose is answering which heat a bundle came from. If a
   * customer asks for traceability and that sentence appears, somebody believes
   * it. The system must never state a negative fact it did not determine.
   */
  failed: string | null
}

const EMPTY_TREE: TreeState = {
  key: '',
  ancestry: [],
  rootLot: null,
  nodes: new Map(),
  failed: null,
}

/**
 * "Traces back to HEAT-2026-0847", or the honest alternatives.
 *
 * THE SYSTEM MUST NEVER STATE A NEGATIVE FACT IT DID NOT DETERMINE. This
 * component is why that rule exists. It used to render "no heat number on this
 * chain" whenever the ancestry walk threw -- a factual claim about physical
 * steel, produced by a network error, on the one screen whose whole purpose is
 * answering which heat a bundle came from. A customer asking for traceability
 * would have been told, in the system's own voice, that there was none.
 *
 * Three outcomes, never two. Exported so the distinction is directly testable;
 * see negative-claims.test.ts.
 */
export function TraceSummary({
  failed,
  heat,
  ancestry,
  onSelect,
}: {
  failed: string | null
  heat: string | null
  ancestry: GenealogyRow[]
  onSelect: (lotId: string) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="border-b border-border bg-surface px-3 py-2">
      <div className="text-label uppercase tracking-[0.06em] text-ink-3">
        {t('lots.tracesBackTo')}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {failed !== null ? (
          <span role="alert" className="text-danger">
            {t('lots.ancestryFailed')} — {failed}
          </span>
        ) : heat === null ? (
          <span className="text-ink-3">{t('lots.noHeat')}</span>
        ) : (
          <span className="text-h2 font-semibold text-ink" data-numeric>
            {heat}
          </span>
        )}
        {failed === null && (
          <span className="text-caption text-ink-3">
            {t('lots.generations', { count: ancestry.length })}
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1 text-caption text-ink-2">
        {[...ancestry]
          .sort((a, b) => b.depth - a.depth)
          .map((row, index) => (
            <span key={row.lot_id} className="flex items-center gap-1">
              {index > 0 && <span className="text-ink-3">→</span>}
              <button
                type="button"
                onClick={() => onSelect(row.lot_id)}
                className="rounded-control px-1 py-0.5 hover:bg-bg"
                data-numeric
              >
                {row.lot_code}
              </button>
              <span className="text-ink-3 tabular-nums" data-numeric>
                {kg(row.weight_kg)}
              </span>
              {row.machine_code !== null && <span className="text-ink-3">@{row.machine_code}</span>}
            </span>
          ))}
      </div>
    </div>
  )
}

export function GenealogyTree({
  rootLotId,
  selectedLotId,
  onSelect,
}: {
  rootLotId: string | null
  selectedLotId: string | null
  onSelect: (lotId: string) => void
}) {
  const { t } = useTranslation()
  const [tree, setTree] = useState<TreeState>(EMPTY_TREE)
  const key = rootLotId ?? ''

  useEffect(() => {
    if (key === '') return
    let cancelled = false
    fetchAncestry(key)
      .then((ancestry) => {
        if (cancelled) return
        // Root the downward tree at the ORIGINAL COIL, not at the lot that was
        // clicked. The question this screen answers is "this bundle — where did
        // it come from, and what else came from the same coil".
        const root = ancestry.reduce<GenealogyRow | null>(
          (deepest, row) => (deepest === null || row.depth > deepest.depth ? row : deepest),
          null
        )
        if (root === null) {
          setTree({ key, ancestry, rootLot: null, nodes: new Map(), failed: null })
          return
        }
        const asLot: LotRow = {
          id: root.lot_id,
          lot_code: root.lot_code,
          lot_type: root.lot_type,
          status: root.status,
          weight_kg: root.weight_kg,
          width_mm: root.width_mm,
          thickness_mm: root.thickness_mm,
          piece_count: root.piece_count,
          parent_lot_id: root.parent_lot_id,
          coil_receipt_id: root.coil_receipt_id,
          current_machine_id: null,
          location: null,
          created_at: '',
        }
        setTree({
          key,
          ancestry,
          rootLot: asLot,
          nodes: new Map([
            [
              asLot.id,
              { lot: asLot, children: null, loading: false, expanded: false, error: null },
            ],
          ]),
          failed: null,
        })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setTree({
            ...EMPTY_TREE,
            key,
            failed: error instanceof Error ? error.message : 'the ancestry walk did not answer',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [key])

  const current = tree.key === key ? tree : EMPTY_TREE
  const { ancestry, rootLot, nodes } = current

  /**
   * Expanding fetches one generation. The fetch happens OUTSIDE the state
   * updater — an updater must be pure, and React invokes it twice in
   * development, which would fire the request twice.
   */
  const toggle = useCallback(
    (lotId: string) => {
      const node = nodes.get(lotId)
      if (node === undefined) return

      const patch = (id: string, change: (n: TreeNode) => TreeNode) =>
        setTree((previous) => {
          const target = previous.nodes.get(id)
          if (target === undefined) return previous
          const updated = new Map(previous.nodes)
          updated.set(id, change(target))
          return { ...previous, nodes: updated }
        })

      if (node.expanded) {
        patch(lotId, (n) => ({ ...n, expanded: false }))
        return
      }
      // Children already fetched: expanding again costs nothing.
      if (node.children !== null) {
        patch(lotId, (n) => ({ ...n, expanded: true }))
        return
      }

      patch(lotId, (n) => ({ ...n, loading: true, error: null }))
      void fetchChildren(lotId)
        .then((children) => {
          setTree((previous) => {
            const target = previous.nodes.get(lotId)
            if (target === undefined) return previous
            const updated = new Map(previous.nodes)
            updated.set(lotId, { ...target, children, loading: false, expanded: true })
            for (const child of children) {
              if (!updated.has(child.id)) {
                updated.set(child.id, {
                  lot: child,
                  children: null,
                  loading: false,
                  expanded: false,
                  error: null,
                })
              }
            }
            return { ...previous, nodes: updated }
          })
        })
        .catch((error: unknown) => {
          patch(lotId, (n) => ({
            ...n,
            loading: false,
            error: error instanceof Error ? error.message : t('lots.childrenFailed'),
          }))
        })
    },
    [nodes, t]
  )

  /**
   * Flattens only what is open.
   *
   * A collapsed node contributes one row regardless of how many bundles hang
   * beneath it, so the 1 -> 8 -> 320 case renders 1 row closed, 9 open one
   * level, and 49 with a single strip opened — never 329.
   */
  const visible: { node: TreeNode; depth: number }[] = []
  const walk = (lotId: string, depth: number) => {
    const node = nodes.get(lotId)
    if (node === undefined) return
    visible.push({ node, depth })
    if (!node.expanded || node.children === null) return
    for (const child of node.children) walk(child.id, depth + 1)
  }
  if (rootLot !== null) walk(rootLot.id, 0)

  // ---------------------------------------------------------------------------
  // OPEN THE STORY, WITHIN A BUDGET
  // ---------------------------------------------------------------------------
  //
  // The panel used to arrive showing ONE row and a "+", on the screen the design
  // calls "the answer the owner has never had". Nobody clicks a plus sign to
  // find out whether a system is worth buying.
  //
  // But eager-loading everything would undo the lazy fetch this component exists
  // to do — a coil fans out to 14 strips and hundreds of bundles, and each
  // expansion is a query. So it opens generations only while the whole tree
  // still fits in a glance. A wide coil stops early and keeps its "+", which is
  // the honest outcome: the panel is not claiming to have shown you everything.
  const autoExpanded = useRef<Set<string>>(new Set())
  useEffect(() => {
    autoExpanded.current = new Set()
  }, [key])

  useEffect(() => {
    if (rootLot === null) return
    if (visible.length >= AUTO_EXPAND_NODE_BUDGET) return
    // Shallowest first, so the tree opens evenly rather than diving down one
    // branch and leaving its siblings shut.
    const next = visible.find(
      ({ node, depth }) =>
        depth < AUTO_EXPAND_MAX_DEPTH &&
        !node.expanded &&
        !node.loading &&
        node.error === null &&
        !autoExpanded.current.has(node.lot.id)
    )
    if (next === undefined) return
    // Recorded BEFORE the call, and never cleared while this root is selected.
    // That is the loop guard: a node the operator then collapses by hand is not
    // reopened, and a node whose fetch returns nothing is not retried forever.
    autoExpanded.current.add(next.node.lot.id)
    toggle(next.node.lot.id)
  })

  if (rootLotId === null) {
    return (
      <div className="flex h-40 items-center justify-center text-ink-3">{t('lots.selectLot')}</div>
    )
  }

  // Three outcomes, not two. A failed walk is not a lot without a heat number.
  const heat = ancestry.find((row) => row.heat_no !== null)?.heat_no ?? null
  const failed = current.failed

  return (
    <div>
      <TraceSummary failed={failed} heat={heat} ancestry={ancestry} onSelect={onSelect} />

      {/* Downward: lazy. */}
      <div>
        {visible.map(({ node, depth }) => (
          <TreeRow
            key={node.lot.id}
            node={node}
            depth={depth}
            selectedLotId={selectedLotId}
            onToggle={toggle}
            onSelect={onSelect}
          />
        ))}
      </div>

      <div className="px-3 py-2 text-caption text-ink-3">
        {t('lots.nodesRendered', { count: visible.length })}
      </div>
    </div>
  )
}
