import { useTranslation } from 'react-i18next'

import { cn } from '@/shared/lib/utils'

/**
 * A one-button language toggle, for chrome too narrow for the two-chip
 * `LanguageSwitcher` in the office sidebar.
 *
 * It lives in `shared/ui` rather than `app/` because the operator screens are
 * `features/` code, and a feature importing from `app/` inverts the layering
 * SYSTEM_DESIGN §9 sets out. The sidebar keeps the two-chip switcher: there is
 * room for it there, and showing both languages side by side is better when
 * there is space, because the reader can see the option they are NOT on.
 *
 * The label is always the language you would switch TO, written in that
 * language. A worker looking for Urdu scans for "اردو", never for whatever the
 * current language happens to call it — and a button reading "English" while
 * you are already reading English says nothing about what pressing it does.
 */
export function LanguageToggle({
  className,
  tone = 'floor',
}: {
  className?: string
  tone?: 'floor' | 'office'
}) {
  const { i18n, t } = useTranslation()

  const next = i18n.language === 'ur' ? 'en' : 'ur'
  const label = next === 'ur' ? 'اردو' : 'English'

  return (
    <button
      type="button"
      lang={next}
      title={t('nav.language')}
      onClick={() => {
        void i18n.changeLanguage(next)
      }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-(--radius-control) border-(length:--rule) px-3',
        tone === 'floor'
          ? 'min-h-12 border-chrome-fg-2/30 text-body text-chrome-fg'
          : 'min-h-(--size-touch-office) border-border bg-surface text-body text-ink-2',
        className
      )}
    >
      {label}
    </button>
  )
}
