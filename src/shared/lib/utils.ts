import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/**
 * Merge Tailwind classes, letting later ones win over earlier conflicts.
 *
 * The shadcn convention. `twMerge` is what makes a component's default classes
 * overridable at the call site without `!important`.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS EXTENDED RATHER THAN THE STOCK `twMerge`
 * ---------------------------------------------------------------------------
 *
 * SYSTEM_DESIGN §8 names its type scale `display / h1 / h2 / body / label /
 * caption`, so Tailwind generates `text-display`, `text-body` and friends. It
 * also names colours `ink`, `ink-2`, `ink-3`, so it generates `text-ink-3`.
 *
 * Stock tailwind-merge cannot tell those apart. It knows `text-<x>` is a colour
 * unless `<x>` is one of ITS font sizes (xs, sm, base…), so it reads
 * `text-display` as a colour, decides it conflicts with `text-ink-3`, and DROPS
 * IT. The class never reaches the DOM and the element renders at the inherited
 * size.
 *
 * That is not hypothetical. The operator's weight display — the 48px figure §8
 * calls "the number being entered" — rendered at 14.5px, the office body size,
 * because its class list was
 *
 *     cn('text-display font-semibold leading-none', 'text-ink-3')
 *              ^^^^^^^^ silently removed
 *
 * and no test caught it: every selector still found the element, the DOM still
 * had the text, and the only symptom was a number a third of the size it should
 * be on a wall tablet three metres away.
 *
 * The previous author hit this and worked around it by writing every size as
 * `text-(length:--text-body)`, where the `length:` hint tells tailwind-merge it
 * is a font size. That works, but it puts the burden on every call site forever
 * — and your editor's Tailwind plugin actively suggests "simplify this to
 * text-body", which reintroduces the bug.
 *
 * Registering the six names here fixes it once, for both spellings, everywhere.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['display', 'h1', 'h2', 'body', 'label', 'caption'] }],
    },
  },
})

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
