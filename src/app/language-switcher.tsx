import { useTranslation } from 'react-i18next'

import { cn } from '@/shared/lib/utils'
import { SUPPORTED_LANGUAGES } from '@/shared/i18n'

/**
 * Language switcher. SYSTEM_DESIGN §8 principle 4 — both languages are always
 * available, on every screen.
 *
 * Each option is labelled in its OWN language, never translated. A worker
 * looking for Urdu scans for "اردو", not for whatever the current language
 * calls it.
 */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { i18n, t } = useTranslation()

  const native: Record<string, string> = { en: 'English', ur: 'اردو' }

  return (
    <div
      className={cn('inline-flex items-center gap-1', className)}
      role="group"
      aria-label={t('nav.language')}
    >
      {SUPPORTED_LANGUAGES.map((lng) => {
        const active = i18n.language === lng
        return (
          <button
            key={lng}
            type="button"
            lang={lng}
            aria-pressed={active}
            onClick={() => {
              void i18n.changeLanguage(lng)
            }}
            // The active language is the DARK chip, not the accent one.
            // §8 (amended): "One accent... for primary actions only -- never a
            // heading colour, never a highlight." Which language you are reading
            // in is a state, not an action, and safety orange on it competes
            // with the one control on the screen that is an action.
            className={cn(
              'min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) px-3',
              'text-body',
              active
                ? 'border-chrome bg-chrome font-semibold text-chrome-fg'
                : 'border-border bg-surface text-ink-2'
            )}
          >
            {native[lng]}
          </button>
        )
      })}
    </div>
  )
}
