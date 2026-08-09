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
 * Clears first. The keypad is controlled and the screen keeps its value across
 * a lot selection, so typing straight in appended to whatever was there -- the
 * first version of this helper produced 22,030 from a 2,430 target and failed
 * on an assertion that was correct.
 */
async function typeOnKeypad(page: Page, digits: string): Promise<void> {
  const backspace = page.getByRole('button', { name: /backspace|مٹائیں/i })
  for (let i = 0; i < 12; i++) await backspace.click()
  for (const d of digits) {
    await page.getByRole('button', { name: new RegExp(`^${d}$`) }).click()
  }
}

test('/office/skus shows 136, not 0', async ({ page }) => {
  await page.goto('/office/skus')
  await signIn(page, OFFICE)

  // The claim under test. Before the fix this read "0 current SKUs" over a
  // database holding 136, because a 401'd fetch was coalesced to an empty array.
  const header = page.locator('header')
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

    const lotText = (await firstLot.textContent()) ?? ''
    const inKg = Number((/([\d,]+(?:\.\d+)?)\s*kg/.exec(lotText)?.[1] ?? '0').replace(/,/g, ''))
    expect(inKg).toBeGreaterThan(0)

    await firstLot.click()

    // Type the weight that produces this band's loss.
    const outKg = Math.round(inKg * (1 - c.pct / 100))
    await typeOnKeypad(page, String(outKg))

    // THE LIVE DERIVED READOUT — §8's "single most valuable interaction".
    // The verdict badge must show the right band before anything is saved.
    await expect(page.getByRole('status').filter({ hasText: c.verdict })).toBeVisible({
      timeout: 10_000,
    })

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

  const body = page.locator('body')
  await expect(body).toContainText(/Could not load|لوڈ نہیں ہو سکی/i, { timeout: 20_000 })
  await expect(body).not.toContainText(/No coils at this machine|اس مشین پر کوئی کوائل نہیں/i)
})
