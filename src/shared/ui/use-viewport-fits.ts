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

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(`(min-height: ${MIN_OPERATOR_VIEWPORT_PX}px)`)
  query.addEventListener('change', onChange)
  return () => {
    query.removeEventListener('change', onChange)
  }
}

function getSnapshot(): boolean {
  return window.matchMedia(`(min-height: ${MIN_OPERATOR_VIEWPORT_PX}px)`).matches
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
  return useSyncExternalStore(subscribe, getSnapshot, () => true)
}
