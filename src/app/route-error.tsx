import { useTranslation } from 'react-i18next'
import { isRouteErrorResponse, useRouteError } from 'react-router-dom'

/**
 * The last line before a wall tablet shows a stack trace.
 *
 * This exists because one did. `calc.widthSplit` refuses to widen a coil — it
 * throws, correctly, because it mirrors Postgres and that is a real error there.
 * But it is also called on every keystroke for the live readout, and when an
 * operator typed a weight into the width field the throw escaped a `useMemo`,
 * killed the render, and put React's developer error page on a screen bolted to
 * a pickling line.
 *
 * The specific bug is fixed at source: deriveFields no longer lets a calc throw
 * escape. This is the guard for the next one, because there will be a next one,
 * and the cost of finding it this way is an operator standing in front of a dead
 * machine deciding the system cannot be trusted.
 *
 * What it deliberately does NOT do:
 *
 *   - It does not offer a way onward. §8 gives the operator screen no
 *     navigation, and a crash is not the moment to invent some.
 *   - It does not claim anything about their work. It says what is true —
 *     nothing was saved — and nothing more. "Your entry is safe" would be a
 *     guess, and a wrong guess here is a lost weighing.
 *   - It does not hide the detail. A supervisor needs something to relay, so the
 *     message is on screen in Latin text, small, under the plain-language part.
 */
export function RouteError() {
  const error = useRouteError()
  const { t } = useTranslation()

  const detail = isRouteErrorResponse(error)
    ? `${String(error.status)} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : String(error)

  return (
    <div
      data-density="operator"
      role="alert"
      className="flex h-dvh flex-col items-center justify-center gap-4 bg-bg px-8 text-center"
    >
      <h1 className="text-h1 font-bold text-danger">{t('error.title')}</h1>
      <p className="max-w-xl text-body text-ink-2">{t('error.body')}</p>

      {/* Latin and left-to-right whatever the surrounding language is: this is
          for whoever is called over, and it has to be readable aloud down a
          phone. */}
      <p
        dir="ltr"
        lang="en"
        className="max-w-xl rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-3 py-2 font-mono text-caption text-ink-3"
      >
        {detail}
      </p>

      <button
        type="button"
        data-slot="button"
        onClick={() => {
          // A reload, not a router navigation: whatever state produced this is
          // exactly what must not be carried forward.
          window.location.reload()
        }}
        className="mt-2 rounded-(--radius-control) bg-primary px-8 text-body font-bold text-primary-fg"
      >
        {t('error.reload')}
      </button>
    </div>
  )
}
