# auth

Login, PIN entry, role guards. SYSTEM_DESIGN §9.

**Belongs here:** the two sign-in paths (email/password for owner, office and
supervisor; 6-digit PIN for operators), the `useAuth` hook, `<RoleGuard>`, and
the post-login redirect that sends each role to its own shell.

**Does not belong here:** authorisation _rules_. SYSTEM_DESIGN §6 — "Enforced by
Postgres RLS, not by hiding UI." A guard here decides which screen renders; it
never decides what data a user may read. If a guard is the only thing stopping
access, the policy is missing.
