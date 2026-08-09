import { describe, expect, it } from 'vitest'

import { cn } from './utils'

/**
 * The §8 type scale must survive `cn()`.
 *
 * This is a regression guard for a SILENT failure. Stock tailwind-merge reads
 * `text-display` as a colour utility — because `display` is not one of ITS font
 * sizes — decides it conflicts with `text-ink-3`, and drops it. The element then
 * renders at the inherited size with no error, no warning, and no failing
 * selector: the DOM still contains the text, so every query still finds it.
 *
 * It cost us the operator weight display, which §8 requires to be 48px on a
 * wall tablet and which shipped at 14.5px.
 *
 * Every assertion below pairs a size with a colour, because a size ALONE always
 * survives — the bug only appears when both are present, which is the normal
 * case in a real component.
 */
describe('cn keeps the §8 type scale alongside §8 colours', () => {
  const SIZES = ['display', 'h1', 'h2', 'body', 'label', 'caption'] as const
  const COLOURS = ['ink', 'ink-2', 'ink-3', 'primary', 'ok', 'warn', 'danger'] as const

  for (const size of SIZES) {
    for (const colour of COLOURS) {
      it(`keeps text-${size} next to text-${colour}`, () => {
        const out = cn(`text-${size}`, `text-${colour}`)
        expect(out).toContain(`text-${size}`)
        expect(out).toContain(`text-${colour}`)
      })
    }
  }

  it('keeps the verbose length: spelling too, so both forms are safe', () => {
    const out = cn('text-(length:--text-display)', 'text-ink-3')
    expect(out).toContain('text-(length:--text-display)')
    expect(out).toContain('text-ink-3')
  })

  it('still lets a later size beat an earlier one — that is what cn is for', () => {
    expect(cn('text-body', 'text-display')).toBe('text-display')
    expect(cn('text-display', 'text-body')).toBe('text-body')
  })

  it('still lets a later colour beat an earlier one', () => {
    expect(cn('text-ink', 'text-danger')).toBe('text-danger')
  })

  it('does not confuse a size with a colour of the same name', () => {
    // Both are `text-*`; neither may evict the other.
    const out = cn('text-h2 text-warn')
    expect(out).toContain('text-h2')
    expect(out).toContain('text-warn')
  })
})
