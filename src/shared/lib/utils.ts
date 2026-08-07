import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/**
 * Merge Tailwind classes, letting later ones win over earlier conflicts.
 *
 * The shadcn convention. `twMerge` is what makes a component's default classes
 * overridable at the call site without `!important`.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
