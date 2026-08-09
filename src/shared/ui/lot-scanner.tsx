import type { Html5Qrcode } from 'html5-qrcode'
import { useEffect, useId, useRef, useState } from 'react'

import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'

/**
 * Scan a lot QR, or type the code.
 *
 * DP-01 M09: "Scanning replaces typing lot IDs. This removes the single
 * largest source of manual error at zero hardware cost — the camera is already
 * in the tablet."
 *
 * THE MANUAL FALLBACK IS ALWAYS PRESENT, never revealed only after the camera
 * fails. A smudged label, a dead camera or a lens full of mill dust must not
 * strand an operator mid-shift; if the fallback is hidden behind an error
 * state, the operator's route around it is the paper register.
 *
 * The label carries a large human-readable code for exactly this reason
 * (DP-01 M09), so what is typed here is what is printed on the coil.
 */
export interface LotScannerProps {
  /** Fires for both a successful scan and a submitted manual entry. */
  onScan: (lotCode: string) => void
  /** Camera unavailable, or scanning deliberately disabled. */
  disabled?: boolean
  /** Shown beneath the frame. An unknown or consumed lot is a clear message,
   *  never a silent failure (DP-01 M09). */
  error?: string
  labels: {
    manualEntry: string
    manualPlaceholder: string
    submit: string
    cameraStarting: string
    cameraUnavailable: string
  }
  className?: string
}

export function LotScanner({
  onScan,
  disabled = false,
  error,
  labels,
  className,
}: LotScannerProps) {
  const regionId = useId().replace(/:/g, '')
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const [cameraState, setCameraState] = useState<'starting' | 'running' | 'unavailable'>('starting')
  const [manual, setManual] = useState('')

  // Derived, not set in the effect: `disabled` is already known at render, and
  // setting state synchronously in an effect causes a cascading render.
  const displayState = disabled ? 'unavailable' : cameraState

  useEffect(() => {
    if (disabled) return

    let cancelled = false
    let scanner: Html5Qrcode | undefined

    // Loaded on demand, not in the main bundle. The decoder is ~300 kB and is
    // needed only when a scanner is actually on screen -- a tablet on a weak
    // mill signal should not pay for it to open a report.
    void import('html5-qrcode')
      .then(({ Html5Qrcode }) => {
        if (cancelled) return
        scanner = new Html5Qrcode(regionId, false)
        scannerRef.current = scanner

        scanner
          .start(
            { facingMode: 'environment' },
            { fps: 10, qrbox: { width: 240, height: 240 } },
            (decoded) => {
              onScan(decoded)
            },
            // Per-frame decode misses are the normal case, not an error worth
            // surfacing. Swallowing them keeps the operator's screen quiet.
            undefined
          )
          .then(() => {
            if (!cancelled) setCameraState('running')
          })
          .catch(() => {
            // No camera, no permission, or an insecure origin. Not fatal: the
            // manual field below is already on screen.
            if (!cancelled) setCameraState('unavailable')
          })
      })
      .catch(() => {
        // The chunk itself failed to load -- offline on first use. The manual
        // field still works, which is the whole reason it is always rendered.
        if (!cancelled) setCameraState('unavailable')
      })

    return () => {
      cancelled = true
      // stop() rejects if start() never resolved; nothing to clean up then.
      void scanner?.stop().catch(() => undefined)
    }
  }, [regionId, disabled, onScan])

  function submitManual(): void {
    const code = manual.trim()
    if (code.length === 0) return
    onScan(code)
    setManual('')
  }

  return (
    <div data-slot="lot-scanner" className={cn('flex flex-col gap-4', className)}>
      <div
        id={regionId}
        className={cn(
          'flex min-h-56 items-center justify-center overflow-hidden',
          'rounded-(--radius-card) border border-border bg-surface',
          'text-(length:--text-body) text-ink-2'
        )}
      >
        {displayState === 'starting' && labels.cameraStarting}
        {displayState === 'unavailable' && labels.cameraUnavailable}
      </div>

      {error !== undefined && error !== '' && (
        <p role="alert" className="text-(length:--text-body) font-medium text-danger">
          {error}
        </p>
      )}

      {/* Always rendered. Never gated behind a camera failure. */}
      <div className="flex flex-col gap-2">
        <label
          htmlFor={`${regionId}-manual`}
          className="text-(length:--text-label) font-medium uppercase tracking-[0.06em] text-ink-2"
        >
          {labels.manualEntry}
        </label>
        <div className="flex gap-2">
          <Input
            id={`${regionId}-manual`}
            value={manual}
            onChange={(e) => {
              setManual(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitManual()
            }}
            placeholder={labels.manualPlaceholder}
            // Lot codes are Western Arabic and Latin in both languages, so the
            // field stays LTR even under dir="rtl".
            dir="ltr"
            className="flex-1 font-medium"
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="button" onClick={submitManual} disabled={manual.trim().length === 0}>
            {labels.submit}
          </Button>
        </div>
      </div>
    </div>
  )
}
