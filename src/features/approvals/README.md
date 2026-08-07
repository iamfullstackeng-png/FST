# approvals

The supervisor queue. SYSTEM_DESIGN §9, DP-01 M14.

**Belongs here:** the pending queue sorted by severity, card detail with photo
and derived figures, approve/reject with note, and the shift summary.

**Notes:** approval is impossible if the balance fails — enforced by
`trg_job_card_status`, not by this UI. Approved cards are immutable; the only
way back is `fn.reopen_job_card`, which records a reason in `audit_log`.
Rejection returns to the operator with a reason, in Urdu.
