import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

/**
 * ============================================================================
 * ANY ASSERTION THAT WOULD PASS AGAINST A BLANK PAGE IS NOT AN ASSERTION.
 * ============================================================================
 *
 * This suite has now produced the same defect three times in three costumes,
 * and every one of them was GREEN:
 *
 *   1. A filter over an empty set. The set was empty because the query had
 *      failed, and "no rows matched" and "nothing was asked" render alike.
 *
 *   2. A probe that passed for the wrong reason. `waitFor(() => expect(x).toBeNull())`
 *      polled once before the navigation painted, found nothing, and succeeded
 *      against the exact code it was written to catch.
 *
 *   3. A screen check that could not fail. A demo walk scored 16/16 asserting
 *      `\w` against whole-body text — which always contains the sidebar, so it
 *      would have passed over a completely blank main panel.
 *
 * The common shape is an assertion whose success does not depend on the thing
 * under test. Two habits follow, and they are the rule of this harness:
 *
 *   ANCHOR ON A POSITIVE, SETTLED STATE. Wait for something that is only true
 *   when the code worked — a specific element, a known value — and only then
 *   assert what must be absent. An absence is meaningless until you know when
 *   you are looking.
 *
 *   SCOPE TO THE THING UNDER TEST. Assert against the panel that renders the
 *   feature, not against the whole document. Page chrome is present on every
 *   screen including a broken one.
 *
 * Before adding an assertion, ask: would this still pass if the component
 * rendered nothing at all? If yes, it is not testing anything.
 */

// Initialises i18n and binds it to react-i18next. The screens call
// useTranslation() directly, and only the router imports this module in the
// app — so without it here every label renders as its raw key.
import '@/shared/i18n'

/**
 * What jsdom does not provide, and the operator screens require.
 *
 * Each of these is a real browser API the wall tablet depends on. Stubbing them
 * here rather than in each test keeps the tests about the RULE being asserted
 * instead of about jsdom's gaps.
 */

// Unmount between tests. Without it a screen from a previous test is still in
// the document and a `getByText` can match the wrong one — which would make a
// navigation test pass for the wrong reason, since "the old lot is still on
// screen" is exactly what these tests are looking for.
afterEach(() => {
  cleanup()
})

/**
 * A viewport the operator layout accepts.
 *
 * ViewportGuard refuses to render a wall-tablet screen shorter than
 * MIN_OPERATOR_VIEWPORT_PX (680) and shows a "this device is too short" message
 * instead. That is correct behaviour and exactly what a component test must not
 * trip over, or every assertion here would be against that message rather than
 * against the screen.
 */
Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 1024 })
Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1440 })

/**
 * matchMedia that ACTUALLY EVALUATES the query.
 *
 * jsdom ships one, so a `typeof !== 'function'` guard never replaces it — and
 * jsdom's returns `matches: false` for everything. `useViewportFits` asks
 * `(min-height: 680px)`, got false, and ViewportGuard rendered "this device is
 * too short" over a 1024px-high test window.
 *
 * Only min-/max- width and height are handled, because that is all the app
 * asks. Anything else returns false rather than guessing — a media query this
 * does not understand should look unmatched, not silently matched.
 */
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  configurable: true,
  value: (query: string) => {
    const evaluate = (): boolean => {
      const m = /\((min|max)-(width|height):\s*(\d+)px\)/.exec(query)
      if (m === null) return false
      const [, bound, axis, raw] = m
      const px = Number(raw)
      const actual = axis === 'width' ? window.innerWidth : window.innerHeight
      return bound === 'min' ? actual >= px : actual <= px
    }
    return {
      get matches() {
        return evaluate()
      },
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }
  },
})

/** crypto.randomUUID — used for the outbox idempotency key on every save. */
if (typeof globalThis.crypto?.randomUUID !== 'function') {
  let n = 0
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    writable: true,
    value: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  })
}

/** ResizeObserver — Radix primitives construct one on mount. */
if (typeof globalThis.ResizeObserver !== 'function') {
  globalThis.ResizeObserver = class {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
  }
}

// jsdom implements neither. Radix calls both on any focus-trapping surface.
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = vi.fn()
}
if (typeof Element.prototype.hasPointerCapture !== 'function') {
  Element.prototype.hasPointerCapture = vi.fn(() => false)
}
