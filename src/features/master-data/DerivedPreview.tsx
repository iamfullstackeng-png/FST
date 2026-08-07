import { calc, CalcInputError, type PipeShape } from '@/shared/calc'
import { cn } from '@/shared/lib/utils'

/**
 * Live derived preview for the SKU form.
 *
 * DP-01 M06: "As dimensions and wall are typed, show strip_width_mm and
 * kg_per_m updating, plus weight per 6.096 m piece. THIS IS THE SCREEN WHERE A
 * DATA-ENTRY ERROR BECOMES VISIBLE."
 *
 * That last sentence is the whole design. A wrong digit in a wall thickness
 * looks like nothing in a form field; the same digit turns a 0.68 kg/m pipe
 * into a 1.16 kg/m one, and that is obvious. The preview exists so the error is
 * caught here rather than found six months later in a yield report.
 *
 * PREVIEW, NOT AUTHORITY. These come from the calc.* TypeScript mirror
 * (SYSTEM_DESIGN §3). What is stored is recomputed by Postgres inside
 * fn.version_pipe_sku, and parity.test.ts is what keeps the two identical.
 */

export interface DerivedPreviewProps {
  shape: PipeShape | null
  odMm: number | null
  sideAMm: number | null
  sideBMm: number | null
  wallMm: number | null
  cutLengthM: number
  labels: {
    stripWidth: string
    kgPerM: string
    perPiece: string
    incomplete: string
  }
  className?: string
}

function Figure({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[length:--text-label] font-medium uppercase tracking-[0.06em] text-ink-2">
        {label}
      </span>
      <span className="text-[length:--text-h1] font-semibold text-ink" data-numeric>
        {value}
        <span className="ms-1 text-[length:--text-body] font-normal text-ink-2">{unit}</span>
      </span>
    </div>
  )
}

export function DerivedPreview({
  shape,
  odMm,
  sideAMm,
  sideBMm,
  wallMm,
  cutLengthM,
  labels,
  className,
}: DerivedPreviewProps) {
  let stripWidth: number | null = null
  let kgPerM: number | null = null
  let error: string | null = null

  try {
    stripWidth = calc.stripWidth(shape, odMm, sideAMm, sideBMm, wallMm)
    kgPerM = calc.kgPerM(shape, odMm, sideAMm, sideBMm, wallMm)
  } catch (e: unknown) {
    // A physically impossible entry — wall at or past the radius, a negative
    // side. Shown, not swallowed: this is the error the preview exists to
    // surface, and it is the same guard Postgres will raise on save.
    error = e instanceof CalcInputError ? e.message : String(e)
  }

  const perPiece = kgPerM === null ? null : kgPerM * cutLengthM

  // The em-dash rule (WeightDisplay): a value that has not been computed shows
  // a dash, never 0. A zero kg/m would read as a real, if absurd, figure.
  const show = (v: number | null, dp: number): string =>
    v === null
      ? '—'
      : v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })

  return (
    <div
      data-slot="derived-preview"
      className={cn('rounded-[--radius-card] border border-border bg-surface p-4', className)}
    >
      {error !== null ? (
        <p role="alert" className="text-[length:--text-body] font-medium text-danger">
          {error}
        </p>
      ) : (
        <div className="flex flex-wrap gap-8">
          <Figure label={labels.stripWidth} value={show(stripWidth, 2)} unit="mm" />
          <Figure label={labels.kgPerM} value={show(kgPerM, 4)} unit="kg/m" />
          <Figure label={labels.perPiece} value={show(perPiece, 3)} unit="kg" />
        </div>
      )}
      {error === null && stripWidth === null && (
        <p className="mt-3 text-[length:--text-body] text-ink-3">{labels.incomplete}</p>
      )}
    </div>
  )
}
