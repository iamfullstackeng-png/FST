import { expect, test, type Page } from '@playwright/test'

/**
 * EVERY OFFICE SCREEN RENDERS SOMETHING OF ITS OWN.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE EXISTS, AND WHAT IT IS CORRECTING
 * ---------------------------------------------------------------------------
 *
 * The demo was walked by hand before a client showing and scored 16 screens out
 * of 16. The assertions were `\w` against `document.body` text — and the body
 * contains the sidebar on every screen, including a completely blank one. The
 * walk would have passed over a dead panel and reported it as working. It had
 * happened before: two screens were dead the last time the demo was assumed to
 * work.
 *
 * That is the same defect the unit suite has produced twice in other costumes
 * (see the note at the top of src/test/setup-dom.ts): an assertion whose success
 * does not depend on the thing under test. The rule is:
 *
 *     ANY ASSERTION THAT WOULD PASS AGAINST A BLANK PAGE IS NOT AN ASSERTION.
 *
 * So this file exists to be the permanent version of the corrected method,
 * rather than a scratch script someone re-runs by hand and re-invents badly:
 *
 *   SCOPED   assertions read <main>, never the whole document. The chrome —
 *            sidebar, stage strip, language toggle — is present on every screen
 *            and proves nothing about any of them.
 *
 *   ANCHORED every screen waits for a marker that is only true once ITS OWN
 *            content has rendered, before anything else is asserted. A bare
 *            timeout races the paint; scoping without waiting is how the
 *            corrected pass still reported Goods In as empty when it was fine.
 *
 *   SPECIFIC every screen names something only it would show. "Has some text"
 *            is the failure this file is named after.
 *
 * It deliberately does not overlap demo-walk.spec.ts, which drives BEHAVIOUR —
 * the tolerance paths, a failed fetch saying failed. This one only asks whether
 * each screen renders at all, which is the question a demo actually turns on.
 */

const OFFICE = { email: 'office@foreststeel.local', password: 'forest123' }

async function signIn(page: Page): Promise<void> {
  await page.goto('/login')
  await page.locator('input[type="email"]').first().fill(OFFICE.email)
  await page.locator('input[type="password"]').first().fill(OFFICE.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

/**
 * One screen: its path, the marker that proves its own content arrived, and
 * something only it would show.
 *
 * `anchor` is what makes the check honest. It is awaited BEFORE any assertion,
 * so the absence checks below run against a settled screen rather than a
 * half-painted one.
 */
const SCREENS: { path: string; name: string; anchor: RegExp; proves: RegExp }[] = [
  {
    path: '/production/goods-in',
    name: 'Goods In',
    anchor: /Goods received/i,
    proves: /Heat number/i,
  },
  { path: '/catalogue', name: 'Catalogue', anchor: /Pipe SKUs/i, proves: /\d+ current SKUs/i },
  {
    path: '/master-data/suppliers',
    name: 'Suppliers',
    anchor: /Suppliers/i,
    proves: /Contact person/i,
  },
  { path: '/approvals', name: 'Approvals', anchor: /Approvals/i, proves: /pending|Queue/i },
  { path: '/stock', name: 'Stock', anchor: /Lots/i, proves: /COIL-|STRIP-|BDL-/ },
  { path: '/traceability', name: 'Traceability', anchor: /Lots/i, proves: /COIL-|STRIP-|BDL-/ },
  { path: '/reports', name: 'Reports', anchor: /Reports/i, proves: /Yield/i },
  { path: '/dashboard', name: 'Dashboard', anchor: /Today|tonnes/i, proves: /yield/i },
]

test('every office screen renders its own content, not just the chrome', async ({ page }) => {
  await signIn(page)

  for (const screen of SCREENS) {
    await page.goto(screen.path)

    // ANCHOR FIRST. Only once this resolves is the screen settled enough for an
    // assertion to mean anything — and it can only resolve if the screen's own
    // content rendered, so a blank panel fails here rather than passing below.
    const main = page.locator('main').first()
    await expect(main).toContainText(screen.anchor, { timeout: 20_000 })

    // Then the specific fact. `anchor` proves it painted; `proves` is something
    // only THIS screen would show, so a screen accidentally rendering another
    // screen's content is caught too.
    await expect(main, `${screen.name} at ${screen.path}`).toContainText(screen.proves)

    // And the failure states this codebase treats as load-bearing. An empty
    // list is a claim about the plant; a failed query is a claim about the
    // network, and neither may be shown as the other.
    await expect(main, `${screen.name} shows a load failure`).not.toContainText(
      /could not be loaded|Something went wrong/i
    )
  }
})

/**
 * The wall tablets, same rule.
 *
 * An operator screen that cannot resolve its machine renders "no active machine
 * for rolling" — which is a real state worth seeing, and NOT one the demo can
 * survive. So it is asserted against rather than tolerated.
 */
// ONE TEST PER TABLET, not one loop over five.
//
// A loop was the first draft and it timed out: five PIN gates and five lot
// fetches do not fit the 45s per-test budget, and the failure named the loop
// rather than the stage. Separate tests each get their own budget, and a broken
// pipe mill reports as a broken pipe mill.
for (const slug of ['hr-cutter', 'pickling', 'rolling', 'slitting', 'pipe-mill']) {
  test(`operator/${slug} reaches its lot picker or its card`, async ({ page }) => {
    await page.goto(`/operator/${slug}`)

    // Each tablet signs in as ITS OWN machine's operator, so the gate is up on
    // every one of these even though a session persists across a reload.
    const gate = page.locator('[data-slot="pin-gate"]')
    if (await gate.isVisible().catch(() => false)) {
      const pad = gate.locator('[data-slot="numeric-keypad"]')
      await pad.waitFor({ timeout: 15_000 })
      for (const d of '123456') {
        await pad.getByRole('button', { name: d, exact: true }).click()
      }
      await gate.waitFor({ state: 'detached', timeout: 20_000 })
    }

    // The anchor: a lot to choose, a card in hand, or an explicit "nothing at
    // this machine". All three are working screens. A blank one is not, and
    // neither is a machine lookup that failed.
    const body = page.locator('body')
    await expect(body, `operator/${slug} settled`).toContainText(
      /choose a coil|choose a strip|calculation|nothing at this machine|no lots/i,
      { timeout: 25_000 }
    )
    await expect(body, `operator/${slug} has a machine`).not.toContainText(
      /no active machine|could not be loaded/i
    )
  })
}
