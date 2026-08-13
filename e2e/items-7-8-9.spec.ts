import { expect, test, type Page } from '@playwright/test'

/**
 * Items 7, 8 and 9 in a real browser.
 *
 * SAME METHOD AS screens-not-blank.spec.ts, deliberately — scoped to <main>,
 * anchored on a marker that is only true once the screen's own content has
 * rendered, then specific. That file explains why at length and the rule it is
 * named after applies here unchanged:
 *
 *     ANY ASSERTION THAT WOULD PASS AGAINST A BLANK PAGE IS NOT AN ASSERTION.
 *
 * What this file adds is behaviour those checks cannot reach. "The coil history
 * screen rendered" is not the same claim as "the coil history screen does not
 * report work in progress as loss", and it is the second one the demo turns on.
 *
 * ---------------------------------------------------------------------------
 * WHY THE COIL JOURNEY TEST DISCOVERS ITS COILS RATHER THAN NAMING THEM
 * ---------------------------------------------------------------------------
 *
 * The two states worth proving — a stage not yet reached, and steel still
 * standing at an earlier one — depend on which coils the demo seed has walked
 * how far. Hard-coding COIL-2026-0218 would pass until the next reseed and then
 * fail for a reason that has nothing to do with the screen.
 *
 * So it walks the coils the lots browser actually offers and asserts that BOTH
 * states were seen across them. If a reseed ever stops covering one, this fails
 * and says which — which is the honest outcome, because a demo whose data no
 * longer exercises the not-reached path is a demo that cannot show it.
 */

const OFFICE = { email: 'office@foreststeel.local', password: 'forest123' }

async function signIn(page: Page): Promise<void> {
  await page.goto('/login')
  await page.locator('input[type="email"]').first().fill(OFFICE.email)
  await page.locator('input[type="password"]').first().fill(OFFICE.password)
  await page.locator('button[type="submit"]').first().click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 })
}

/** Every screen here fails the same way, so the check is written once. */
async function expectNoLoadFailure(page: Page, where: string): Promise<void> {
  await expect(page.locator('main').first(), `${where} reports a load failure`).not.toContainText(
    /could not be loaded|Something went wrong/i
  )
}

test('finished stock traces every bundle to its coil and heat number', async ({ page }) => {
  await signIn(page)
  await page.goto('/inventory')

  const main = page.locator('main').first()
  await expect(main).toContainText(/Finished stock/i, { timeout: 20_000 })
  // Something only this screen shows: it is the only one that reports stock per
  // PRODUCT with a coil count beside it.
  await expect(main).toContainText(/Coils/i)
  await expectNoLoadFailure(page, 'Finished stock')

  // The totals must be real numbers, not the em dash a null renders as.
  await expect(main).toContainText(/\d[\d,]*\.\d{3}/)

  // THE POINT OF THE MODULE. Open the bundles behind the first product and
  // check each one names the coil it came off.
  await main.getByRole('button', { name: /^Bundles$/ }).first().click()

  await expect(main).toContainText(/From coil/i, { timeout: 20_000 })
  await expect(main).toContainText(/Heat no\./i)

  // Every bundle row carries a lot code AND a coil link. Asserted per row, not
  // over the whole table: one traced bundle among five untraced ones would
  // satisfy a table-wide regex.
  const bundleRows = main.locator('tr', { has: page.locator('td a[href*="/traceability/coil/"]') })
  const traced = await bundleRows.count()
  expect(traced, 'no bundle on hand names its source coil').toBeGreaterThan(0)

  for (let i = 0; i < traced; i++) {
    const row = bundleRows.nth(i)
    await expect(row, `bundle row ${String(i)} has no bundle code`).toContainText(/BDL-/)
    // The heat number is the fact that makes the trace worth anything. An em
    // dash here would mean the chain broke and the screen said so quietly.
    await expect(row, `bundle row ${String(i)} has no heat number`).toContainText(/[A-Z]+-[A-Z0-9-]+/)
  }
})

test('the coil journey shows losses, work in progress and unreached stages apart', async ({
  page,
}) => {
  await signIn(page)
  await page.goto('/stock')

  const main = page.locator('main').first()
  await expect(main).toContainText(/COIL-/, { timeout: 20_000 })

  // Item 8's entry point: one click from any coil in the lots browser.
  const historyLinks = main.locator('a[href*="/traceability/coil/"]')
  const available = await historyLinks.count()
  expect(available, 'no coil in the lots browser offers a history link').toBeGreaterThan(0)

  const hrefs: string[] = []
  for (let i = 0; i < Math.min(available, 8); i++) {
    const href = await historyLinks.nth(i).getAttribute('href')
    if (href !== null) hrefs.push(href)
  }

  let sawNotReached = false
  let sawWaiting = false
  let sawLoss = false

  for (const href of hrefs) {
    await page.goto(href)

    // ANCHOR: the journey's own header. Only true once the six rows are in.
    await expect(main).toContainText(/Receipt to pipe/i, { timeout: 20_000 })
    await expectNoLoadFailure(page, `coil journey ${href}`)

    // Six rows, always, in the order the steel moves.
    for (const stage of ['Goods in', 'HR cutter', 'Pickling', 'Rolling', 'Slitting', 'Pipe mill']) {
      await expect(main, `${href} is missing the ${stage} row`).toContainText(stage)
    }

    const rows = main.locator('ol > li')
    await expect(rows).toHaveCount(6)

    for (let i = 0; i < 6; i++) {
      const row = rows.nth(i)
      const text = (await row.innerText()).replace(/\s+/g, ' ')

      if (/Not yet reached/i.test(text)) {
        sawNotReached = true
        // NEVER AS ZERO. An unreached stage carries no weight, no loss and no
        // percentage — a row of zeros would say the machine ran and produced
        // nothing, which is a different and much worse claim.
        expect(text, `an unreached row quotes a weight: ${text}`).not.toMatch(/\d\skg/)
        expect(text, `an unreached row quotes a percentage: ${text}`).not.toMatch(/%/)
      }

      if (/still at the previous stage/i.test(text)) {
        sawWaiting = true
        // WORK IN PROGRESS IS NOT LOSS. The waiting figure must never be the
        // one carrying the minus sign — that conflation is what reported an
        // 88.6% loss on a plant that had lost 4.3%.
        const waiting = row.locator('span', { hasText: /still at the previous stage/i }).first()
        await expect(waiting, 'work in progress is rendered as a loss').not.toHaveClass(
          /text-danger/
        )
      }

      if (text.includes('−')) sawLoss = true
    }

    // The headline. Either a real total or an explicit "nothing processed yet";
    // never a bare zero, and never blank.
    await expect(main).toContainText(/Total loss/i)
    await expect(main).toContainText(/of what was received|Nothing processed yet/i)
  }

  // Both states have to have been exercised, or this test proved less than it
  // claims. Named separately so a failure says which one the data stopped
  // covering.
  expect(sawLoss, 'no coil showed a loss at any hop').toBe(true)
  expect(sawNotReached, 'no coil showed a stage that has not been reached').toBe(true)
  expect(sawWaiting, 'no coil showed steel still standing at an earlier stage').toBe(true)
})

test('a split coil reports its total loss without counting the steel still in the yard', async ({
  page,
}) => {
  await signIn(page)
  await page.goto('/stock')

  const main = page.locator('main').first()
  await expect(main).toContainText(/COIL-/, { timeout: 20_000 })

  const historyLinks = main.locator('a[href*="/traceability/coil/"]')
  const count = Math.min(await historyLinks.count(), 8)

  const hrefs: string[] = []
  for (let i = 0; i < count; i++) {
    const href = await historyLinks.nth(i).getAttribute('href')
    if (href !== null) hrefs.push(href)
  }

  let checked = false

  for (const href of hrefs) {
    await page.goto(href)
    await expect(main).toContainText(/Receipt to pipe/i, { timeout: 20_000 })

    const body = (await main.innerText()).replace(/\s+/g, ' ')
    if (!/still at the previous stage/i.test(body)) continue

    // THE REGRESSION, ON THE SCREEN. This is the split coil: part of it moved
    // on and part is standing in the yard. The total loss must be the sum of
    // what each stage consumed and did not return -- a few per cent -- and not
    // the difference between the receipt and what is left, which on a
    // half-processed coil is most of it.
    // Tolerant of the whitespace between the spans: the figure and its
    // percentage are separate flex children, so innerText joins them with
    // nothing rather than with a space.
    // Case-insensitive: the label is uppercased in CSS and innerText reports the
    // transformed text, so it arrives as "TOTAL LOSS".
    const total = /Total loss\s*([\d,]+\.\d{3})\s*kg\s*\(\s*([\d.]+)\s*%/i.exec(body)
    expect(total, `could not read the total loss from: ${body.slice(-400)}`).not.toBeNull()

    const pct = Number(total?.[2])
    expect(
      pct,
      `a split coil reports ${String(pct)}% loss — work in progress is being counted as loss again`
    ).toBeLessThan(25)

    checked = true
    break
  }

  expect(checked, 'no split coil was available to check').toBe(true)
})

test('standards: a changed pipe length is what the app reads back, with no deploy', async ({
  page,
}) => {
  await signIn(page)
  await page.goto('/master-data/standards')

  const main = page.locator('main').first()
  await expect(main).toContainText(/Standards/i, { timeout: 20_000 })
  await expect(main).toContainText(/Standard pipe length/i)
  await expectNoLoadFailure(page, 'Standards')

  // The panels that are surfacing settings which already drove the engine.
  await expect(main).toContainText(/Expected loss/i)
  await expect(main).toContainText(/Edge trim allowance/i)
  await expect(main).toContainText(/Per machine/i)

  const pipeLength = main.locator('input[type="number"]').first()
  const original = await pipeLength.inputValue()
  expect(Number(original)).toBeGreaterThan(0)

  /**
   * Saves and waits for the WRITE ITSELF, not for a moment to pass.
   *
   * Reloading straight after the click races the mutation: the first run of this
   * test passed and the second failed on the same code, which is the signature
   * of a timing assumption rather than a defect. Waiting on the PATCH also
   * asserts the server accepted it — a policy refusal would otherwise show up
   * as "the value did not come back" and read like a persistence bug.
   */
  async function saveAndWait(value: string): Promise<void> {
    await main.locator('input[type="number"]').first().fill(value)
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('production_standard') && r.request().method() === 'PATCH',
        { timeout: 20_000 }
      ),
      main.getByRole('button', { name: /^Save$/ }).first().click(),
    ])
    expect(response.ok(), `the server refused the standards write: ${String(response.status())}`).toBe(
      true
    )
  }

  try {
    await saveAndWait('5.5')

    // RELOADED, not just re-read from the box we typed into. The value has to
    // have gone to the database and come back, which is the whole claim: a
    // client can change it without a developer.
    await page.reload()
    await expect(main).toContainText(/Standard pipe length/i, { timeout: 20_000 })
    await expect(main.locator('input[type="number"]').first()).toHaveValue('5.5')
  } finally {
    // Restore, whatever happened above. A test that leaves the plant's pipe
    // length at 5.5 m has broken the demo it was written to protect.
    await page.reload()
    await expect(main).toContainText(/Standard pipe length/i, { timeout: 20_000 })
    await saveAndWait(original)
    await page.reload()
    await expect(main.locator('input[type="number"]').first()).toHaveValue(original)
  }
})
