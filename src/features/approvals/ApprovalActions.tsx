import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/shared/ui/button'

import { approveCard, rejectCard, reopenCard } from './api'
import type { ReviewRow } from './types'

/**
 * Approve, reject, reopen.
 *
 * There is no weight field here and there is no edit button. Both omissions are
 * deliberate: the column-scope trigger refuses a weight change from a supervisor
 * whatever the screen does, and a UI that appears to offer one teaches him it is
 * his job to correct the operator's numbers — which is the shift in
 * responsibility EP-01 RK-11 warns the whole module can fail on.
 *
 * Reopen is separated from the rest by a rule and framed as a consequence, per
 * DP-01 M14: "Surface it as a distinct, deliberate action — never as an edit
 * button."
 */

type Pending = 'approve' | 'reject' | 'reopen' | null

export function ApprovalActions({
  card,
  onDone,
}: {
  card: ReviewRow
  onDone: (message: string) => void
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState<Pending>(null)
  const [error, setError] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reopening, setReopening] = useState(false)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')

  const run = (which: Exclude<Pending, null>, action: () => Promise<void>, done: string) => {
    setPending(which)
    setError(null)
    action()
      .then(() => {
        setNote('')
        setReason('')
        setRejecting(false)
        setReopening(false)
        onDone(done)
      })
      .catch((cause: unknown) => {
        // The database writes these messages for a person to read —
        // fn.assert_balance prints both sides and the imbalance. Showing it
        // verbatim is more useful than "something went wrong".
        setError(cause instanceof Error ? cause.message : t('common.error'))
      })
      .finally(() => {
        setPending(null)
      })
  }

  const approved = card.status === 'approved'

  return (
    <div className="border-t border-border bg-surface p-3">
      {error !== null && (
        <p role="alert" className="mb-3 rounded-control border border-danger p-2 text-danger">
          {error}
        </p>
      )}

      {approved ? (
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ok">
              ✓ {t('approvals.approved')}
              {card.approved_by_name !== null && ` — ${card.approved_by_name}`}
            </span>
            <Button
              type="button"
              variant="outline"
              className="h-12 px-4"
              onClick={() => setReopening((value) => !value)}
            >
              {t('approvals.reopen')}
            </Button>
          </div>

          {reopening && (
            <div className="mt-3">
              <div className="font-medium text-ink">{t('approvals.reopenTitle')}</div>
              <p className="mt-1 text-caption text-ink-3">{t('approvals.reopenHint')}</p>
              <label className="mt-2 block">
                <span className="text-label uppercase tracking-[0.06em] text-ink-3">
                  {t('approvals.reopenReason')}
                </span>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={2}
                  className="mt-1 w-full rounded-control border border-border bg-bg p-2 text-ink outline-none focus:border-primary"
                />
              </label>
              <Button
                type="button"
                disabled={pending !== null || reason.trim() === ''}
                className="mt-2 h-12 px-4"
                onClick={() =>
                  run('reopen', () => reopenCard(card.job_card_id, reason), t('approvals.reopened'))
                }
              >
                {t('approvals.reopen')}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              disabled={pending !== null}
              className="h-12 min-w-32 px-5"
              onClick={() =>
                run('approve', () => approveCard(card.job_card_id), t('approvals.approved'))
              }
            >
              ✓ {t('approvals.approve')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending !== null}
              className="h-12 min-w-32 px-5"
              onClick={() => setRejecting((value) => !value)}
            >
              {t('approvals.reject')}
            </Button>
          </div>

          {rejecting && (
            <div className="mt-3">
              <div className="font-medium text-ink">{t('approvals.rejectTitle')}</div>
              <p className="mt-1 text-caption text-ink-3">{t('approvals.rejectHint')}</p>
              <label className="mt-2 block">
                <span className="text-label uppercase tracking-[0.06em] text-ink-3">
                  {t('approvals.rejectNote')}
                </span>
                {/*
                  lang and dir are pinned to Urdu on the composer itself, whatever
                  the interface language is. DP-01 M14: the note is written by a
                  supervisor in Urdu and read by an operator in Urdu, and that
                  path must not fall back to English because the supervisor
                  happened to have the app in English.
                */}
                <textarea
                  lang="ur"
                  dir="rtl"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={3}
                  className="mt-1 w-full rounded-control border border-border bg-bg p-2 font-urdu text-body text-ink outline-none focus:border-primary"
                />
              </label>
              {note.trim() === '' && (
                <p className="mt-1 text-caption text-warn">{t('approvals.noteRequired')}</p>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={pending !== null || note.trim() === ''}
                className="mt-2 h-12 px-4"
                onClick={() =>
                  run('reject', () => rejectCard(card.job_card_id, note), t('approvals.rejected'))
                }
              >
                {t('approvals.reject')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
