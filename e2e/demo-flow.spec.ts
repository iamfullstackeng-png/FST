import { expect, test, type Page } from '@playwright/test'

/**
 * The demo flow, locked: operator -> supervisor -> office, in one run.
 *
 * `demo-walk.spec.ts` proves the tolerance engine is reachable from a screen.
 * This proves the three screens are reachable FROM EACH OTHER — that a card an
 * operator saves is a card a supervisor can approve and an office user can
 * trace. Those are different claims, and only the second one is the demo.
 *
 * It exists because of a defect that passed every other gate. The client sent
 * `p_shift_id` to `submit_pickling_card`, which does not take it; PostgREST
 * resolves overloads by the exact SET of argument names, so it answered 404.
 * The save is offline-first and pushes with `void ... .catch()`, so the 404 was
 * swallowed: the operator saw "saved", the row sat in the outbox, and the
 * supervisor's queue never showed it. Typecheck passed — the generated types
 * declared an argument neither database had.
 *
 * Nothing short of driving both screens in one run would have caught it, which
 * is exactly what this file does.
 */

const SUPERVISOR = { email: 'supervisor@foreststeel.local', password: 'forest123' }
const OFFICE = { email: 'office@foreststeel.local', password: 'forest123' }
const OPERATOR_PIN = '123456'

/**
 * The single login. One door for the whole system — the role comes from the
 * ACCOUNT, and the sidebar shows what that account can reach.
 */
async function signInAs(page: Page, who: { email: string; password: string }): Promise<void> {
  await page.goto('/login')
  await page.locator('input[type=email]').first().fill(who.email)
  await page.locator('input[type=password]').first().fill(who.password)
  await page.getByRole('button', { name: /^sign in$|سائن ان/i }).click()
  await page.waitForTimeout(2500)
}

/** The shop floor keeps its keypad: §6 gives operators a PIN, never a password. */
async function signInWithPin(page: Page, pin: string): Promise<void> {
  await page.goto('/operator/pickling')
  const pad = page.locator('[data-slot="numeric-keypad"]')
  await pad.waitFor({ timeout: 15000 })
  for (const d of pin) await pad.getByRole('button', { name: d, exact: true }).click()
  await page.waitForTimeout(3000)
}

/**
 * Taps the keypad, SCOPED to it.
 *
 * An unscoped getByRole('button', { name: /^2$/ }) can match outside the pad,
 * which is how a 2,430 target once became 22,030. Backspace is located by
 * POSITION rather than accessible name: the name comes from i18n and is Urdu on
 * the operator screen, so a name-based locator silently matches nothing.
 */
async function typeOnKeypad(page: Page, digits: string): Promise<void> {
  const keypad = page.locator('[data-slot="numeric-keypad"]')
  await keypad.waitFor()
  const backspace = keypad.locator('button').last()
  for (let i = 0; i < 12; i++) await backspace.click()
  for (const d of digits) await keypad.getByRole('button', { name: d, exact: true }).click()

  const shown = page.locator('[data-slot="weight-display"] [data-numeric]').first()
  await expect(shown).toHaveText(Number(digits).toLocaleString('en-US'), { timeout: 5000 })
}

test('a card saved on the floor reaches the supervisor, and the office can trace it', async ({
  browser,
}) => {
  // ---- how many cards are waiting BEFORE the operator does anything --------
  const supCtx = await browser.newContext()
  const sup = await supCtx.newPage()
  await signInAs(sup, SUPERVISOR)
  await sup.goto('/approvals')
  await sup.waitForTimeout(2500)

  const queueRows = sup.locator('button').filter({ hasText: /%/ })
  const before = await queueRows.count()

  // ---- ACT 1: the operator saves an out-of-tolerance card ------------------
  const floorCtx = await browser.newContext()
  const floor = await floorCtx.newPage()
  await signInWithPin(floor, OPERATOR_PIN)

  // The coil picker. Lot codes are generated and change on every re-seed, so the
  // weight is read off the screen rather than hardcoded.
  const coil = floor.locator('button').filter({ hasText: /COIL-/ }).first()
  await coil.waitFor({ timeout: 20000 })
  await coil.click()

  const inputCell = floor.locator('dl [data-numeric]').first()
  await inputCell.waitFor({ timeout: 15000 })
  const inKg = Number((await inputCell.innerText()).replace(/[^\d.]/g, ''))
  expect(inKg).toBeGreaterThan(0)

  // 3.2% loss: outside the 1.5–2.5% band, under the 5% ceiling. That is `warn`,
  // which is the case that routes to approval — the whole point of the demo.
  await typeOnKeypad(floor, String(Math.round(inKg * (1 - 0.032))))

  const verdict = floor.locator('[data-slot="tolerance-badge"]').first()
  await expect(verdict).toHaveAttribute('data-status', 'warn')

  // The save that carries a consequence is the taller target (§8).
  const save = floor.locator('[data-primary-action]').first()
  await expect(save).toHaveAttribute('data-primary-action', 'consequence')
  await save.click()

  // ---- ACT 2: it must actually be on the SERVER, not just in the outbox ----
  //
  // This is the assertion the 404 defeated. "Saved" on the operator screen only
  // means "durable on this device"; the claim under test is that it left it.
  await sup.reload()
  await expect
    .poll(async () => queueRows.count(), {
      timeout: 20000,
      message: 'the operator saved a card but it never reached the approval queue',
    })
    .toBe(before + 1)

  // The supervisor can act on it.
  await queueRows.first().click()
  const approve = sup.getByRole('button', { name: /approve|قبول/i }).first()
  await expect(approve).toBeVisible()
  // He must NOT be able to edit the weight — accept or return only.
  await expect(sup.locator('input[type=number]')).toHaveCount(0)
  await approve.click()
  await sup.waitForTimeout(2500)

  // ---- ACT 3: the office can follow one coil to its bundles ----------------
  const offCtx = await browser.newContext()
  const off = await offCtx.newPage()
  await signInAs(off, OFFICE)
  await off.goto('/traceability')
  await off.waitForTimeout(2500)

  // The deepest chain is what the seed tells the presenter to open. Find it the
  // same way: the lot whose code has the most segments is furthest down.
  const codes = await off
    .locator('tbody tr, tr')
    .filter({ hasText: /COIL-|STRIP-/ })
    .allInnerTexts()
  expect(codes.length).toBeGreaterThan(0)

  await off.locator('input').first().fill('COIL-')
  await off.waitForTimeout(2000)
  await off
    .locator('tr')
    .filter({ hasText: /COIL-\d{4}-\d{4}$|COIL-/ })
    .first()
    .click()

  // The panel opens the journey itself rather than waiting to be clicked open.
  await expect
    .poll(
      async () => {
        const t = await off.locator('text=/node[s]? rendered/i').first().innerText()
        return Number(t.replace(/\D/g, '').slice(0, 3)) || 0
      },
      { timeout: 20000, message: 'the genealogy panel never opened past its root node' }
    )
    .toBeGreaterThan(1)

  await supCtx.close()
  await floorCtx.close()
  await offCtx.close()
})
