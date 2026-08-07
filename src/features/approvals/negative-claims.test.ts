/**
 * THE SYSTEM MUST NEVER STATE A NEGATIVE FACT IT DID NOT DETERMINE — M14.
 *
 * The lot screens had three instances of this; the approval screens had five,
 * all from catch blocks that reached console.error and then rendered a
 * confident zero. The sharpest is the prior-deviations panel: a supervisor
 * deciding whether a 12% loss is a bad shift or a failing machine reads "none
 * on record" as evidence of the first, when the query that would have shown him
 * the pattern simply did not answer.
 *
 * renderToStaticMarkup, so no jsdom and no testing-library. Each case asserts
 * BOTH halves — the failure shows AND the negative claim is absent.
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ClaimSection } from './CardDetail'

const FAILURE = 'v_job_card_review: 503 upstream connect error'

describe('a claim about a card', () => {
  it('does not say "none on record" when the query failed', () => {
    const html = renderToStaticMarkup(
      createElement(ClaimSection, {
        title: 'Prior deviations',
        failed: FAILURE,
        isEmpty: true,
        emptyLabel: 'None on record.',
        failedLabel: 'Could not load this card',
      })
    )
    expect(html).toContain('Could not load this card')
    expect(html).not.toContain('None on record')
  })

  it('says "none on record" only when the query succeeded and found nothing', () => {
    const html = renderToStaticMarkup(
      createElement(ClaimSection, {
        title: 'Prior deviations',
        failed: null,
        isEmpty: true,
        emptyLabel: 'None on record.',
        failedLabel: 'Could not load this card',
      })
    )
    expect(html).toContain('None on record')
    expect(html).not.toContain('Could not load')
  })

  it('does not say "no photo attached" when the query failed', () => {
    // A photo is evidence. "No photo attached" tells a supervisor the operator
    // did not take one; a failed fetch tells him nothing about that at all.
    const html = renderToStaticMarkup(
      createElement(ClaimSection, {
        title: 'Scale photo',
        failed: FAILURE,
        isEmpty: true,
        emptyLabel: 'No photo attached',
        failedLabel: 'Could not load this card',
      })
    )
    expect(html).toContain('Could not load this card')
    expect(html).not.toContain('No photo attached')
  })

  it('renders the content when there is content, and claims nothing', () => {
    const html = renderToStaticMarkup(
      createElement(
        ClaimSection,
        {
          title: 'Prior deviations',
          failed: null,
          isEmpty: false,
          emptyLabel: 'None on record.',
          failedLabel: 'Could not load this card',
        },
        createElement('span', null, '12.00%')
      )
    )
    expect(html).toContain('12.00%')
    expect(html).not.toContain('None on record')
    expect(html).not.toContain('Could not load')
  })
})
