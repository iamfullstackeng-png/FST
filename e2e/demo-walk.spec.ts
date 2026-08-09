import { expect, test, type Page } from '@playwright/test'

/**
 * The demo walk, in a real browser.
 *
 * This exists because acceptance 3 was verified through psql with the JWT
 * claims set by hand — which proves the tolerance ENGINE and says nothing about
 * whether a screen can reach it. It could not: both screens sent the anon key
 * and 401'd. A claim verified at one layer is not a claim about another, and
 * this file is the difference.
 */

const OFFICE = { email: 'office@foreststeel.local', password: 'forest123' }
const OPERATOR = { email: 'operator@foreststeel.local', password: '123456' }

async function signIn(page: Page, who: { email: string; password: string }): Promise<void> {
  await page.getByRole('heading', { name: /sign in|سائن ان/i }).waitFor()
  const inputs = page.locator('input')
  await inputs.nth(0).fill(who.email)
  await inputs.nth(1).fill(who.password)
  await page.getByRole('button', { name: /sign in|سائن ان/i }).click()
}

/**
 * Taps the 64px keypad, which is the only way an operator enters a number.
 *
 * SCOPED to the keypad. An unscoped getByRole('button', { name: /^2$/ }) can
 * match outside it, which is how a 2,430 target became 22,030 -- and the band
 * assertions then failed against a screen that was behaving correctly.
 *
 * It clears first (the keypad is controlled and keeps its value), and asserts
 * the display afterwards, so a mis-typed entry fails HERE naming both numbers
 * rather than three assertions later as a wrong verdict.
 */
async function typeOnKeypad(page: Page, digits: string): Promise<void> {
  const keypad = page.locator('[data-slot="numeric-keypad"]')
  await keypad.waitFor()

  const key = (label: string) => keypad.getByRole('button', { name: label, exact: true })

  // Clear whatever is there. 12 is past any realistic coil weight.
  const backspace = keypad.locator('button').last()
  for (let i = 0; i < 12; i++) await backspace.click()

  for (const d of digits) await key(d).click()

  // The weight display is the only 40px figure on screen.
  const shown = page.locator('[data-slot="weight-display"] [data-numeric]').first()
  await expect(shown).toHaveText(Number(digits).toLocaleString('en-US'), { timeout: 5000 })
}

test('/office/skus shows 136, not 0', async ({ page }) => {
  await page.goto('/office/skus')
  await signIn(page, OFFICE)

  // The claim under test. Before the fix this read "0 current SKUs" over a
  // database holding 136, because a 401'd fetch was coalesced to an empty array.
  // The PAGE header, not the shell's. Adding app navigation introduced a
  // second <header> and this selector matched both -- the test broke on a
  // screen that had not changed.
  const header = page.locator('header').last()
  await expect(header).toContainText('136', { timeout: 20_000 })
  await expect(header).not.toContainText('0 current')

  // And the rows really arrived, not just the count.
  await expect(page.locator('tbody tr')).not.toHaveCount(0)
})

test('all three tolerance paths, through the operator screen', async ({ page }) => {
  // Each case picks the first coil offered and types a weight that lands the
  // loss in a different band. Bands for a moderate-rust coil (migration 0008):
  // ok 1.5-2.5%, reason_required outside that, approval_required above 5%.
  const cases = [
    { label: 'ok', pct: 2.0, verdict: /Normal|درست/i },
    { label: 'reason_required', pct: 2.8, verdict: /Check|جانچ/i },
    { label: 'approval_required', pct: 6.0, verdict: /Approval needed|منظوری درکار/i },
  ]

  for (const c of cases) {
    await page.goto('/operator/pickling')
    if (
      await page
        .getByRole('heading', { name: /sign in|سائن ان/i })
        .isVisible()
        .catch(() => false)
    ) {
      await signIn(page, OPERATOR)
    }

    // The lot picker. It must offer coils — an empty picker here would mean the
    // fetch failed, which is a different screen entirely.
    const firstLot = page
      .locator('button')
      .filter({ hasText: /^COIL-/ })
      .first()
    await firstLot.waitFor({ timeout: 20_000 })

    // Read the weight from ITS OWN span, not from the button's textContent.
    // textContent concatenates to "COIL-0001-022,480 kg", so a regex over the
    // whole string swallowed the lot code's trailing "02" and made 2,480 into
    // 22,480 -- every typed weight was then wrong and every band assertion
    // failed against a screen behaving correctly.
    const weightText = (await firstLot.locator('[data-numeric]').last().textContent()) ?? ''
    const inKg = Number(weightText.replace(/[^\d.]/g, ''))
    expect(inKg, `parsed weight from "${weightText}"`).toBeGreaterThan(0)

    await firstLot.click()

    // Type the weight that produces this band's loss.
    const outKg = Math.round(inKg * (1 - c.pct / 100))
    await typeOnKeypad(page, String(outKg))

    // THE LIVE DERIVED READOUT — §8's "single most valuable interaction".
    // The verdict badge must show the right band before anything is saved.
    // Located by data-status, not by role+text: the badge splits its mark,
    // label and detail across spans, so a text filter on the role matched
    // nothing even while the right badge was on screen.
    const expected = c.label === 'ok' ? 'ok' : c.label === 'reason_required' ? 'warn' : 'danger'
    await expect(
      page.locator(`[data-slot="tolerance-badge"][data-status="${expected}"]`)
    ).toBeVisible({ timeout: 10_000 })

    // Out of tolerance NEVER blocks saving (§8). All three save.
    await page.getByRole('button', { name: /SAVE|محفوظ/i }).click()
    await expect(page.locator('body')).toContainText(/Saved|محفوظ ہو گیا/i, { timeout: 15_000 })
  }
})

test('a failed lot fetch says failed, and never "no coils"', async ({ page }) => {
  await page.goto('/operator/pickling')
  if (
    await page
      .getByRole('heading', { name: /sign in|سائن ان/i })
      .isVisible()
      .catch(() => false)
  ) {
    await signIn(page, OPERATOR)
  }
  await page
    .locator('button')
    .filter({ hasText: /^COIL-/ })
    .first()
    .waitFor({ timeout: 20_000 })

  // Break the lot query and reload. The operator must be told the LIST could
  // not load — telling them the machine is empty sends them to the supervisor
  // to report missing steel that is physically present.
  await page.route('**/rest/v1/v_lot_current*', (route) => route.abort())
  await page.reload()

  // 45s, not 20: TanStack Query is configured with retry: 2, so the query
  // retries with backoff before it settles into an error state.
  //
  // WORTH RECORDING AS A UX FINDING, not just a test timing detail: with
  // retries the operator watches "Loading…" for the whole retry sequence before
  // being told anything at all. That is better than a wrong "no coils", but a
  // long silent wait on a wall tablet is its own failure -- an operator who
  // waits ten seconds with no feedback walks away. Worth revisiting when the
  // sync worker lands, since both are about what the screen says while it does
  // not yet know.
  const body = page.locator('body')
  await expect(body).toContainText(/Could not load|لوڈ نہیں ہو سکی/i, { timeout: 45_000 })
  await expect(body).not.toContainText(/No coils at this machine|اس مشین پر کوئی کوائل نہیں/i)
})
