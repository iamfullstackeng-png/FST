import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LanguageSwitcher } from '@/app/language-switcher'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/ui/card'
import { Input } from '@/shared/ui/input'
import { LotScanner } from '@/shared/ui/lot-scanner'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { SyncIndicator } from '@/shared/ui/sync-indicator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'
import { WeightDisplay } from '@/shared/ui/weight-display'

/**
 * The design-system showcase, at /dev/components.
 *
 * Every component in every state — default, loading, error, empty, disabled —
 * so the SYSTEM_DESIGN §8 tokens can be checked on a real tablet in daylight
 * before anything is built on top of them.
 *
 * Development only. It is not linked from any shell and must not ship in a
 * production build.
 */

function Section({
  title,
  note,
  children,
}: {
  title: string
  note?: string
  children: React.ReactNode
}) {
  return (
    <section className="border-t border-border pt-6">
      <h2 className="text-(length:--text-h2) font-semibold text-ink">{title}</h2>
      {note !== undefined && <p className="mt-1 text-(length:--text-body) text-ink-2">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

function Swatch({ name, className }: { name: string; className: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div className={`h-14 rounded-(--radius-control) border border-border ${className}`} />
      <span className="text-(length:--text-caption) text-ink-2">{name}</span>
    </div>
  )
}

export function DevComponents() {
  const { t } = useTranslation()
  const [keypadValue, setKeypadValue] = useState('4882')
  const [density, setDensity] = useState<'office' | 'supervisor' | 'operator'>('office')

  return (
    <div data-density={density} className="mx-auto max-w-5xl px-6 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-(length:--text-h1) font-semibold text-ink">Design system</h1>
          <p className="text-(length:--text-body) text-ink-2">
            SYSTEM_DESIGN §8 · check this on the tablet, in daylight
          </p>
        </div>
        <div className="flex items-center gap-3">
          <LanguageSwitcher />
          <div className="flex gap-1">
            {(['office', 'supervisor', 'operator'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setDensity(d)
                }}
                aria-pressed={density === d}
                className={`min-h-(--size-touch-office) rounded-(--radius-control) border px-3 text-(length:--text-body) ${
                  density === d
                    ? 'border-chrome bg-chrome text-chrome-fg'
                    : 'border-border bg-surface text-ink-2'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="mt-8 flex flex-col gap-8">
        <Section
          title="Colour"
          note="One accent and three statuses, over six neutrals. The accent is for primary actions only; green, amber and red mean balance status and never decoration."
        >
          <div className="grid grid-cols-3 gap-4 sm:grid-cols-6">
            <Swatch name="bg" className="bg-bg" />
            <Swatch name="surface" className="bg-surface" />
            <Swatch name="border" className="bg-border" />
            <Swatch name="ink" className="bg-ink" />
            <Swatch name="ink-2" className="bg-ink-2" />
            <Swatch name="ink-3" className="bg-ink-3" />
            <Swatch name="primary" className="bg-primary" />
            <Swatch name="chrome" className="bg-chrome" />
            <Swatch name="ok" className="bg-ok" />
            <Swatch name="warn" className="bg-warn" />
            <Swatch name="danger" className="bg-danger" />
          </div>
          {/* Each status is a triplet — ink, surface, border — because §8 uses
              them as a card, not as a text colour on its own. */}
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-(--radius-card) border-(length:--rule) border-ok-border bg-ok-surface p-3 text-(length:--text-body) font-semibold text-ok">
              ✓ Balanced — within limit
            </div>
            <div className="rounded-(--radius-card) border-(length:--rule) border-warn-border bg-warn-surface p-3 text-(length:--text-body) font-semibold text-warn">
              ⚠ Over limit — needs a reason
            </div>
            <div className="rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-3 text-(length:--text-body) font-semibold text-danger">
              ✕ Returned to the operator
            </div>
          </div>
        </Section>

        <Section
          title="Type"
          note="Barlow Semi Condensed for Latin, Noto Naskh Arabic for Urdu, IBM Plex Mono for every weight, tag and code. Sizes below follow the density you picked above — the floor ramp starts at 19px."
        >
          <div className="flex flex-col gap-2">
            <p className="text-(length:--text-display) font-semibold leading-none" data-numeric>
              4,882
            </p>
            <p className="text-(length:--text-h1) font-bold">Heading 1</p>
            <p className="text-(length:--text-h2) font-semibold">Heading 2</p>
            <p className="text-(length:--text-body)">Body — never below 19px on the floor</p>
            <p className="text-(length:--text-label) font-bold uppercase tracking-[0.06em] text-ink-2">
              Label
            </p>
            <p className="text-(length:--text-caption) text-ink-2">Caption</p>
            <p lang="ur" dir="rtl" className="text-(length:--text-h2)">
              تیزابی صفائی — پیداوار کا وزن لکھیں
            </p>
            {/* The mono face is the point of the tag row: this is the same
                glyph shape as the paper tag wired to the coil. */}
            <p data-numeric className="text-(length:--text-h2) font-semibold">
              FS-0417 · 5,745 kg · 2.9%
            </p>
          </div>
        </Section>

        <Section
          title="WeightDisplay"
          note="The number being entered, at the display size for this density. Missing values show an em dash, never a zero."
        >
          <div className="flex flex-wrap gap-4">
            <WeightDisplay value={4882} />
            <WeightDisplay value={4882.125} precision={3} tone="ok" />
            <WeightDisplay value={null} state="loading" />
            <WeightDisplay value={null} state="empty" />
            <WeightDisplay value={4882} state="disabled" />
            <WeightDisplay value={5301} tone="danger" />
          </div>
        </Section>

        <Section
          title="ToleranceBadge"
          note="Inline, never a modal. Out of tolerance never blocks recording."
        >
          <div className="flex flex-wrap gap-3">
            <ToleranceBadge status="ok" label={t('tolerance.ok')} detail="Loss 98 kg · 1.97%" />
            <ToleranceBadge status="warn" label={t('tolerance.warn')} detail="Loss 12 kg · 0.24%" />
            <ToleranceBadge
              status="danger"
              label={t('tolerance.danger')}
              detail="Loss 301 kg · 6.02%"
            />
          </div>
        </Section>

        <Section title="SyncIndicator" note="Mandatory on every surface — §7.">
          <div className="flex flex-wrap gap-6">
            <SyncIndicator status="synced" label={t('sync.synced')} />
            <SyncIndicator status="pending" label={t('sync.pending')} pendingCount={3} />
            <SyncIndicator status="offline" label={t('sync.offline')} pendingCount={12} />
          </div>
        </Section>

        <Section
          title="NumericKeypad"
          note="64px cells. Controlled, so the derived readout updates as they type."
        >
          <div className="flex flex-wrap items-start gap-8">
            <div className="flex flex-col gap-3">
              <WeightDisplay value={keypadValue === '' ? null : Number(keypadValue)} />
              <NumericKeypad
                value={keypadValue}
                onChange={setKeypadValue}
                labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
                className="w-60"
              />
            </div>
            <div className="flex flex-col gap-3">
              <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
                disabled
              </span>
              <NumericKeypad
                value="1250"
                onChange={() => undefined}
                disabled
                labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
                className="w-60"
              />
            </div>
          </div>
        </Section>

        <Section
          title="Buttons"
          note="Density-driven sizing via [data-slot]. The operator primary action is 72px, full width."
        >
          <div className="flex flex-wrap items-center gap-3">
            <Button>{t('common.save')}</Button>
            <Button variant="secondary">{t('common.cancel')}</Button>
            <Button variant="outline">{t('common.retry')}</Button>
            <Button variant="ghost">{t('common.search')}</Button>
            <Button variant="destructive">{t('tolerance.danger')}</Button>
            <Button disabled>{t('common.save')}</Button>
          </div>
          <div className="mt-4 max-w-md">
            <Button data-primary-action="true">{t('common.save')}</Button>
          </div>
        </Section>

        <Section title="Form controls">
          <div className="flex max-w-md flex-col gap-3">
            <Input placeholder={t('common.search')} />
            <Input placeholder={t('common.search')} disabled />
            <Input aria-invalid placeholder={t('common.error')} />
            <Select>
              <SelectTrigger>
                <SelectValue placeholder={t('common.search')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">light</SelectItem>
                <SelectItem value="moderate">moderate</SelectItem>
                <SelectItem value="heavy">heavy</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex gap-2">
              <Badge>default</Badge>
              <Badge variant="secondary">secondary</Badge>
              <Badge variant="destructive">danger</Badge>
              <Badge variant="outline">outline</Badge>
            </div>
          </div>
        </Section>

        <Section title="Table" note="Office density — information first, touch targets second.">
          <Card>
            <CardHeader>
              <CardTitle className="text-(length:--text-h2)">Lots</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-start">Lot</TableHead>
                    <TableHead className="text-end">Weight</TableHead>
                    <TableHead className="text-end">Width</TableHead>
                    <TableHead className="text-start">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[
                    ['COIL-2026-0847', '4,980', '1,180', 'available'],
                    ['STRIP-0847-03', '612', '153', 'in_process'],
                    ['BDL-0847-03-12', '866', '—', 'consumed'],
                  ].map(([code, kg, mm, status]) => (
                    <TableRow key={code}>
                      <TableCell className="text-start font-medium">{code}</TableCell>
                      <TableCell className="text-end" data-numeric>
                        {kg}
                      </TableCell>
                      <TableCell className="text-end" data-numeric>
                        {mm}
                      </TableCell>
                      <TableCell className="text-start">
                        <Badge variant="secondary">{status}</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <div className="mt-4 rounded-(--radius-card) border border-border bg-surface p-6 text-center text-(length:--text-body) text-ink-2">
            {t('common.empty')}
          </div>
        </Section>

        <Section
          title="LotScanner"
          note="The manual fallback is always visible, never gated behind a camera failure."
        >
          <div className="max-w-md">
            <LotScanner
              onScan={() => undefined}
              disabled
              error={t('scanner.unknownLot')}
              labels={{
                manualEntry: t('scanner.manualEntry'),
                manualPlaceholder: t('scanner.manualPlaceholder'),
                submit: t('scanner.submit'),
                cameraStarting: t('scanner.cameraStarting'),
                cameraUnavailable: t('scanner.cameraUnavailable'),
              }}
            />
          </div>
        </Section>
      </div>
    </div>
  )
}
