import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

/**
 * A screen that is designed but has no data layer yet.
 *
 * The alternative was to build these four screens against the design's own
 * sample figures — FS-0417, 316 expected / 291 made, GRN-0892. That would make
 * a better demo and a worse system. This project's standing rule is that an
 * empty result and a broken result must never look the same; a screen showing
 * numbers no database produced is a third thing, worse than either, because it
 * looks like production and cannot be told apart from it.
 *
 * So these render nothing numeric at all. They state what the screen is, which
 * module has to land first, and where the design for it lives — which is
 * exactly what a reader who clicked the nav item wanted to know.
 */
export interface NotBuiltProps {
  /** What this screen will be, e.g. "Goods received". From i18n at the call site. */
  title: string
  /** The module that has to land first, e.g. "M07". */
  module: string
  /** One sentence on what it will do, once it exists. From i18n. */
  purpose: string
  /** Screen number in the design doc. */
  screen: string
  /** What specifically has to exist first — plain prose, from i18n. */
  blockedOn: string
}

export function NotBuilt({ title, module, purpose, screen, blockedOn }: NotBuiltProps) {
  const { t } = useTranslation()

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-5 px-6 py-12">
      <div className="flex flex-col gap-2">
        <span className="text-label font-bold uppercase tracking-[0.06em] text-warn-ink">
          {t('stub.notBuilt')} · {t('stub.module', { module })}
        </span>
        <h1 className="text-h1 font-bold text-ink">{title}</h1>
        <p className="text-body text-ink-2">{purpose}</p>
      </div>

      {/* Dashed, not solid. The failed-load screen in the design uses a dashed
          glyph for the same reason: dashes read as "nothing is here", solid
          reads as "here is a thing". */}
      <div className="rounded-(--radius-card) border-2 border-dashed border-border bg-surface p-5">
        <div className="text-label font-bold uppercase tracking-[0.06em] text-ink-3">
          {t('stub.plan')}
        </div>
        <p className="mt-2 text-body text-ink-2">{blockedOn}</p>
      </div>

      <p className="text-caption text-ink-3">
        {t('stub.designed', { doc: 'Forest Steel ERP.dc.html', screen })}
      </p>

      <div>
        <Link
          to="/"
          data-slot="button"
          className="inline-flex items-center rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-4 text-body text-ink-2"
        >
          {t('stub.back')}
        </Link>
      </div>
    </main>
  )
}

/**
 * The two designed-but-unbuilt screens, bound to their i18n copy.
 *
 * They live here rather than in the router so the router stays a route table.
 */
export function GoodsInNotBuilt() {
  const { t } = useTranslation()
  return (
    <NotBuilt
      title={t('stub.goodsInTitle')}
      module="M07"
      purpose={t('stub.goodsInPurpose')}
      screen="18"
      blockedOn={t('stub.goodsInBlocked')}
    />
  )
}

/**
 * A production stage whose job card has not been configured yet.
 *
 * Five of the six stages are in this state. They stay in the sidebar rather than
 * being hidden, because the sidebar describes the FACTORY — and the factory has
 * six stages whether or not we have built screens for them. Hiding four of them
 * would draw a plant that does not exist.
 *
 * Each one says what the stage does in the mill, which is the part a client
 * cares about, and then what specifically is missing.
 */
export function StageNotBuilt({
  stage,
  titleKey,
  purposeKey,
}: {
  stage: string
  titleKey: string
  purposeKey: string
}) {
  const { t } = useTranslation()
  return (
    <NotBuilt
      title={t(titleKey)}
      module="M11"
      purpose={t(purposeKey)}
      screen={stage}
      blockedOn={`${t('stage.blockedConfig')} ${t('stage.liveElsewhere')}`}
    />
  )
}

export function DashboardNotBuilt() {
  const { t } = useTranslation()
  return (
    <NotBuilt
      title={t('stub.dashboardTitle')}
      module="M17"
      purpose={t('stub.dashboardPurpose')}
      screen="02"
      blockedOn={t('stub.dashboardBlocked')}
    />
  )
}
