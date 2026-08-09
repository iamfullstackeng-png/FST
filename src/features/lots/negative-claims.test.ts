/**
 * THE SYSTEM MUST NEVER STATE A NEGATIVE FACT IT DID NOT DETERMINE.
 *
 * "No lots match." "None." "No heat number on this chain." Each is a claim
 * about the physical world and each requires a query that succeeded and
 * returned zero rows. A request that failed has determined nothing, and the
 * screen must say so.
 *
 * These are render assertions, not logic assertions, and that is the point: the
 * rule is about what a supervisor READS. `renderToStaticMarkup` runs React
 * without a DOM, so this needs no jsdom and no testing-library — nothing is
 * added to a package.json the other agent is also editing.
 *
 * Each case asserts BOTH halves: that the failure is shown, AND that the
 * negative claim is absent. Asserting only the first would pass against a
 * screen that says "could not load" and "none" in the same breath.
 *
 * i18next is initialised with the REAL en.json rather than stubbed, so these
 * assertions still read as the English a supervisor sees. It also means a key
 * that does not exist fails here: i18next falls back to returning the key
 * itself, so `lots.noMatch` would appear in the markup instead of "No lots
 * match these filters" and the expectation would miss.
 */

import i18n from 'i18next'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initReactI18next } from 'react-i18next'
import { beforeAll, describe, expect, it } from 'vitest'

import en from '@/shared/i18n/en.json'

import { isEmptyArray, resolveQuery } from '@/shared/lib/query-state'

import { GenealogyTree, TraceSummary } from './GenealogyTree'
import { LotBrowser } from './LotBrowser'
import { HistorySlot, LotDetail } from './LotDetail'
import { EMPTY_FILTERS, type GenealogyRow, type LotRow } from './types'

beforeAll(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false },
  })
})

const FAILURE = 'lot: 503 upstream connect error'

describe('resolveQuery', () => {
  it('reports failure ahead of everything else', () => {
    expect(
      resolveQuery({ error: FAILURE, settled: true, data: [], isEmpty: isEmptyArray })
    ).toEqual({ kind: 'failed', message: FAILURE })
  })

  it('does not let a stale key wash the error away', () => {
    // The approval queue's bug exactly: the result was keyed to an older
    // request, so the error was reset to null on its way past and the screen
    // rendered "nothing is waiting for you" while failing every five seconds.
    expect(
      resolveQuery({ error: FAILURE, settled: false, data: [], isEmpty: isEmptyArray })
    ).toEqual({ kind: 'failed', message: FAILURE })
  })

  it('will not call a result empty before the request has answered', () => {
    expect(resolveQuery({ error: null, settled: false, data: [], isEmpty: isEmptyArray })).toEqual({
      kind: 'loading',
    })
  })

  it('calls it empty only when a request succeeded and returned nothing', () => {
    expect(resolveQuery({ error: null, settled: true, data: [], isEmpty: isEmptyArray })).toEqual({
      kind: 'empty',
    })
  })

  it('keeps showing the previous answer while a newer request is in flight', () => {
    const data = [{ id: '1' }]
    expect(resolveQuery({ error: null, settled: false, data, isEmpty: isEmptyArray })).toEqual({
      kind: 'ready',
      data,
    })
  })
})

describe('the lot browser', () => {
  const props = {
    machines: [],
    filters: EMPTY_FILTERS,
    selectedLotId: null,
    onFiltersChange: () => undefined,
    onSelect: () => undefined,
  }

  it('does not claim "no lots match" when the query failed', () => {
    const html = renderToStaticMarkup(
      createElement(LotBrowser, {
        ...props,
        state: { kind: 'failed' as const, message: FAILURE },
      })
    )
    expect(html).toContain('Could not load lots')
    expect(html).not.toContain('No lots match')
  })

  it('still says so when the query succeeded and matched nothing', () => {
    const html = renderToStaticMarkup(
      createElement(LotBrowser, { ...props, state: { kind: 'empty' as const } })
    )
    expect(html).toContain('No lots match')
    expect(html).not.toContain('Could not load lots')
  })

  it('claims nothing at all while the request is outstanding', () => {
    const html = renderToStaticMarkup(
      createElement(LotBrowser, { ...props, state: { kind: 'loading' as const } })
    )
    expect(html).not.toContain('No lots match')
    expect(html).not.toContain('Could not load lots')
  })

  /**
   * The positive twin of the rule. "Limit reached" is a claim about rows the
   * screen never received, and a full page is not evidence of a further one.
   * The footer used to infer it from `rows.length === 200`, so a yard holding
   * exactly 200 matching lots was told to narrow its filters and had nothing to
   * narrow. `more` comes from the 201st row the query asks for and either gets
   * or does not.
   */
  const lotRow = (index: number): LotRow => ({
    id: `lot-${index}`,
    lot_code: `STRIP-0001-${index}`,
    lot_type: 'strip',
    status: 'available',
    weight_kg: '1000.000',
    width_mm: '295.00',
    thickness_mm: '1.80',
    piece_count: null,
    parent_lot_id: null,
    coil_receipt_id: null,
    current_machine_id: null,
    location: null,
    created_at: '2026-08-09T06:00:00Z',
  })

  const page = (count: number, more: boolean) => ({
    kind: 'ready' as const,
    data: {
      rows: Array.from({ length: count }, (_unused, index) => lotRow(index)),
      more,
    },
  })

  it('does not say the limit was reached on a page that is merely full', () => {
    const html = renderToStaticMarkup(
      createElement(LotBrowser, { ...props, state: page(200, false) })
    )
    expect(html).toContain('200 lots')
    expect(html).not.toContain('limit reached')
  })

  it('says so when the database answered that there are more', () => {
    const html = renderToStaticMarkup(
      createElement(LotBrowser, { ...props, state: page(200, true) })
    )
    expect(html).toContain('limit reached')
  })
})

describe("a lot's history", () => {
  it('does not claim "none" when the history did not load', () => {
    const html = renderToStaticMarkup(
      createElement(HistorySlot, { title: 'Produced by', failed: FAILURE, isEmpty: true })
    )
    // Prefix only: renderToStaticMarkup escapes the apostrophe to &#x27;.
    expect(html).toContain('Could not load this lot')
    expect(html).not.toContain('Nothing to show')
  })

  it('says "none" only when the query succeeded and found nothing', () => {
    const html = renderToStaticMarkup(
      createElement(HistorySlot, { title: 'Produced by', failed: null, isEmpty: true })
    )
    expect(html).toContain('Nothing to show')
    expect(html).not.toContain('Could not load')
  })
})

describe('the genealogy trace', () => {
  const ancestry: GenealogyRow[] = []

  it('does not claim "no heat number" when the walk failed', () => {
    // The worst instance of the rule. A customer asking for traceability on a
    // bundle would have been told, in the system's own voice, that the steel
    // has no heat number — on the evidence of a dropped connection.
    const html = renderToStaticMarkup(
      createElement(TraceSummary, {
        failed: FAILURE,
        heat: null,
        ancestry,
        onSelect: () => undefined,
      })
    )
    expect(html).toContain('Could not trace this lot')
    expect(html).not.toContain('No heat number')
  })

  it('says "no heat number" only when the walk succeeded and there was none', () => {
    const html = renderToStaticMarkup(
      createElement(TraceSummary, { failed: null, heat: null, ancestry, onSelect: () => undefined })
    )
    expect(html).toContain('No heat number')
    expect(html).not.toContain('Could not trace')
  })

  it('shows the heat number when the walk found one', () => {
    const html = renderToStaticMarkup(
      createElement(TraceSummary, {
        failed: null,
        heat: 'HEAT-DEMO-0847',
        ancestry,
        onSelect: () => undefined,
      })
    )
    expect(html).toContain('HEAT-DEMO-0847')
    expect(html).not.toContain('No heat number')
  })
})

describe('the screens still mount', () => {
  // Cheap guard that the extractions above did not leave a component that only
  // renders in pieces. Effects do not run under renderToStaticMarkup, so this
  // asserts the initial frame and nothing more.
  it('renders the tree and the detail panel with nothing selected', () => {
    const empty: LotRow[] = []
    expect(
      renderToStaticMarkup(
        createElement(GenealogyTree, {
          rootLotId: null,
          selectedLotId: null,
          onSelect: () => undefined,
        })
      )
    ).toContain('Select a lot')
    expect(renderToStaticMarkup(createElement(LotDetail, { lot: null, machines: [] }))).toContain(
      'No lot selected'
    )
    expect(empty).toHaveLength(0)
  })
})
