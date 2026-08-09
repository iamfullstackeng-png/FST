import { useSyncExternalStore } from 'react'

/**
 * Viewport-height check for operator surfaces.
 *
 * Split from ViewportGuard so that file exports only a component -- otherwise
 * Fast Refresh cannot hot-reload it.
 */

/**
 * Measured against the §8 operator layout:
 *
 *   status bar          48
 *   lot context        ~47   (18px code + 16px detail)
 *   weight display     ~96   (40px figure + unit + padding)
 *   derived readout    ~24
 *   keypad             280   (4 rows x 64px + 3 gaps x 8px)
 *   save                72
 *   padding and gaps   ~92
 *   ------------------------
 *                     ~659
 *
 * 680 leaves a small margin for browser chrome. Raise it if the layout grows;
 * do not lower it to make a device pass.
 */
export const MIN_OPERATOR_VIEWPORT_PX = 680

/**
 * ONE MediaQueryList for the module, created lazily.
 *
 * Calling window.matchMedia() inside getSnapshot built a NEW MediaQueryList on
 * every read. useSyncExternalStore calls getSnapshot during render and again
 * while committing, and a fresh object each time is what React reads as "the
 * store changed" -- so it re-rendered, read again, saw another new object, and
 * looped until it hit the update-depth limit. The operator screen died with
 * "Maximum update depth exceeded" and never reached the lot picker.
 *
 * A unit test would not have caught this: the hook is correct in isolation and
 * only loops once React drives it in a browser.
 */
let mediaQuery: MediaQueryList | null = null

function query(): MediaQueryList {
  mediaQuery ??= window.matchMedia(`(min-height: ${MIN_OPERATOR_VIEWPORT_PX}px)`)
  return mediaQuery
}

function subscribe(onChange: () => void): () => void {
  const q = query()
  q.addEventListener('change', onChange)
  return () => {
    q.removeEventListener('change', onChange)
  }
}

function getSnapshot(): boolean {
  return query().matches
}

// Stable identity. An inline arrow here is a new function every render.
function getServerSnapshot(): boolean {
  return true
}

/**
 * `useSyncExternalStore` rather than an effect: viewport size is external state
 * React does not own, and reading it through an effect would mean setting state
 * synchronously on mount — a cascading render, and a frame where the wrong
 * branch is shown.
 */
export function useViewportFits(): boolean {
  // Server snapshot returns true: nothing is rendered headlessly here, and
  // assuming failure would flash the error on every hydration.
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
