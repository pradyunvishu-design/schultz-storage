/* End-to-end check of the production build. Run `npm run build` first, then `npm run verify`. */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from './server.mjs'

const shots = new URL('./.shots/', import.meta.url).pathname
mkdirSync(shots, { recursive: true })

const { url, close } = await serve()
const browser = await chromium.launch()
let failed = 0

// Catalog and reservation requests advertise that the preview has no backend.
const expectedUnconfigured = (status, responseUrl) => status === 503 && /\/api\/public\/(catalog|reservations)$/.test(responseUrl)

console.log('\napi (unconfigured preview)')
for (const [label, fn] of [
  ['GET /api/health reports unconfigured', async () => {
    const res = await fetch(`${url}api/health`)
    const body = await res.json()
    assert.equal(res.status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.configured, false)
  }],
  ['GET /api/auth/config reports unconfigured', async () => {
    const res = await fetch(`${url}api/auth/config`)
    assert.equal(res.status, 200)
    assert.equal((await res.json()).configured, false)
  }],
  ['GET /api/public/catalog returns 503 not_configured', async () => {
    const res = await fetch(`${url}api/public/catalog`)
    assert.equal(res.status, 503)
    assert.equal((await res.json()).error, 'not_configured')
  }],
  ['POST /api/public/reservations returns 503 not_configured (never fakes success)', async () => {
    const res = await fetch(`${url}api/public/reservations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    assert.equal(res.status, 503)
    assert.equal((await res.json()).error, 'not_configured')
  }],
  ['GET /api/admin/overview is denied without a session', async () => {
    const res = await fetch(`${url}api/admin/overview`)
    assert.equal(res.status, 503)
    const body = await res.json()
    assert.equal(body.error, 'not_configured')
    assert.ok(!JSON.stringify(body).includes('service_role'))
  }],
  ['retired legacy endpoints return 410', async () => {
    const res = await fetch(`${url}api/leads`, { method: 'POST' })
    assert.equal(res.status, 410)
  }],
]) {
  try {
    await fn()
    console.log(`  ok    ${label}`)
  } catch (e) {
    failed++
    console.log(`  FAIL  ${label}\n        ${e.message.split('\n').slice(0, 4).join('\n        ')}`)
  }
}

for (const vp of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
]) {
  const { name, width, height, ...device } = vp
  const context = await browser.newContext({ viewport: { width, height }, ...device })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const problems = []
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !(m.text().includes('503') && expectedUnconfigured(503, m.location().url)) && problems.push(`console ${m.type()}: ${m.text()} (${m.location().url})`))
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('requestfailed', (r) => !/ERR_ABORTED/.test(r.failure()?.errorText) && problems.push(`request failed: ${r.url()}`))
  page.on('response', (r) => r.status() >= 400 && !expectedUnconfigured(r.status(), r.url()) && problems.push(`${r.status()}: ${r.url()}`))

  const step = async (label, fn) => {
    try {
      await fn()
      console.log(`  ok    ${label}`)
    } catch (e) {
      failed++
      console.log(`  FAIL  ${label}\n        ${e.message.split('\n').slice(0, 4).join('\n        ')}`)
    }
  }
  const shot = (n, opts) => page.screenshot({ path: `${shots}${name}-${n}.png`, ...opts })
  const dialog = page.locator('dialog')
  const fill = async (root, contact = '281-555-0142') => {
    await root.getByLabel('Name').fill('Sam Ortiz')
    await root.getByLabel('Phone or email').fill(contact)
  }

  console.log(`\n${name} ${width}x${height}`)
  await page.goto(url, { waitUntil: 'load' })
  await page.waitForTimeout(1500)
  await page.waitForTimeout(1200)
  await shot('hero')

  await step('no horizontal overflow', async () => {
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
    assert.ok(sw <= cw, `scrollWidth ${sw} > ${cw}`)
  })

  await step('all images load', async () => {
    for (const img of await page.locator('img').all()) {
      await img.scrollIntoViewIfNeeded()
      await img.evaluate((el) => el.decode())
      assert.ok(await img.evaluate((el) => el.naturalWidth > 0), await img.getAttribute('src'))
    }
  })

  await step('map embed loads', async () => {
    await page.locator('iframe').scrollIntoViewIfNeeded()
    await page.waitForTimeout(3000)
    assert.ok(page.frames().some((f) => f.url().includes('google.com/maps')), 'map frame missing')
    await shot('map')
  })

  await step('nav anchors resolve', async () => {
    const missing = await page.evaluate(() =>
      [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')).filter((h) => !document.querySelector(h)),
    )
    assert.deepEqual(missing, [])
  })

  if (device.isMobile) {
    await step('mobile menu opens and navigates', async () => {
      await page.getByRole('button', { name: 'Open menu' }).click()
      await shot('menu')
      await page.locator('#mobile-nav').getByText('Amenities').click()
      await page.waitForTimeout(900)
      assert.equal(await page.locator('#mobile-nav').count(), 0)
      const top = await page.locator('#amenities').evaluate((el) => el.getBoundingClientRect().top)
      assert.ok(Math.abs(top) < 120, `landed at ${top}`)
    })
  }

  await step('commercial inquiry modal: prefill, validation, submit, Escape', async () => {
    await page.getByRole('button', { name: 'Request a Commercial Tour' }).click()
    await dialog.waitFor()
    assert.match(await dialog.getByLabel('Unit type needed').inputValue(), /Commercial Warehouse, 14' × 40'/)
    await dialog.getByRole('button', { name: 'Request a tour' }).click()
    await dialog.getByText('Enter your name.').waitFor()
    await fill(dialog, '12345')
    await dialog.getByRole('button', { name: 'Request a tour' }).click()
    await dialog.getByText('Enter a 10-digit phone number').waitFor()
    await shot('modal')
    await fill(dialog)
    await dialog.getByRole('button', { name: 'Request a tour' }).click()
    await dialog.getByTestId('lead-result').waitFor()
    await shot('modal-done')
    const mail = await dialog.getByRole('link', { name: 'Email request' }).getAttribute('href')
    assert.match(decodeURIComponent(mail), /^mailto:schultzstorage@outlook.com.*Commercial Warehouse[\s\S]*Sam Ortiz[\s\S]*281-555-0142/)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  })

  await step('hero search reads plain language', async () => {
    const box = page.getByLabel('What are you storing?', { exact: true }).first()
    const area = page.locator('#need-search')
    for (const [q, a] of [
      ['28 ft travel trailer', "A 14' × 30' enclosed unit"],
      ['contractor tools and a work van', "A 14' × 40' enclosed unit"],
      ['furniture from a two-bedroom', "An 8' × 20' vault"],
      ['park my 35 foot truck outside', 'An open parking spot'],
      ['14x50', "A 14' × 50' enclosed unit"],
      ['95 ft boat', 'Longer than our deepest unit'],
      ['stuff', 'Tell us a little more'],
      ['38 ft RV', "A 14' × 40' enclosed unit"],
    ]) {
      await box.fill(q)
      await area.getByText(a).waitFor()
    }
    await area.scrollIntoViewIfNeeded()
    await page.evaluate(() => scrollTo({ top: innerWidth > 800 ? 0 : 380, behavior: 'instant' }))
    await page.waitForTimeout(300)
    await shot('search')
    await area.getByRole('button', { name: 'Adjust the length' }).click()
    assert.equal(await page.locator('#finder').getByRole('slider').inputValue(), '38')
    assert.equal(await page.getByRole('button', { name: 'Boat or RV, inside' }).getAttribute('aria-pressed'), 'true')
    await page.waitForTimeout(900)
  })

  await step('roll-up door closes, drags open', async () => {
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
    const door = page.locator('#roll-door')
    await door.scrollIntoViewIfNeeded()
    await door.getByRole('button', { name: 'Close the door' }).click()
    await door.getByRole('button', { name: 'Open the door' }).waitFor()
    await page.waitForTimeout(1400)
    await shot('door-closed')
    const b = await door.boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.7)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.2, { steps: 8 })
    await page.mouse.up()
    await door.getByRole('button', { name: 'Close the door' }).waitFor()
  })

  await step('space planner: add, drag, turn, keyboard, remove, resize, send', async () => {
    const planner = page.locator('#planner')
    await planner.scrollIntoViewIfNeeded()
    const items = planner.locator('.planner-item')
    await planner.getByRole('button', { name: 'Landscaper' }).click()
    assert.equal(await items.count(), 6)
    await planner.getByRole('button', { name: 'Workbench' }).click()
    assert.equal(await items.count(), 7)
    await items.first().scrollIntoViewIfNeeded()
    const before = await items.first().getAttribute('transform')
    const b = await items.first().boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.9, b.y + b.height / 2, { steps: 6 })
    await page.mouse.up()
    assert.notEqual(await items.first().getAttribute('transform'), before)
    await planner.getByText('Some items overlap').waitFor()
    await shot('planner')
    await items.last().focus()
    const kb = await items.last().getAttribute('transform')
    await page.keyboard.press('ArrowRight')
    assert.notEqual(await items.last().getAttribute('transform'), kb)
    await planner.getByRole('button', { name: 'Turn', exact: true }).click()
    await planner.getByRole('button', { name: 'Remove', exact: true }).click()
    assert.equal(await items.count(), 6)
    await planner.getByRole('button', { name: "50'", exact: true }).click()
    await planner.getByRole('button', { name: 'Send this plan' }).click()
    assert.match(await dialog.getByLabel('Unit type needed').inputValue(), /14' × 45' or 50'/)
    assert.match(await dialog.getByLabel(/What your business does/).inputValue(), /Planned for 14' × 50': 1 × 18' trailer, 2 × mower, 3 × pallet/)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  })

  await step('unit finder recommends sizes', async () => {
    const finder = page.locator('#finder')
    await finder.getByRole('button', { name: 'Vehicle, outside' }).click()
    await finder.getByText('An open parking spot').waitFor()
    await finder.getByRole('slider').fill('44')
    await finder.getByText("A 14' × 50' enclosed unit").waitFor()
    await finder.getByRole('slider').fill('80')
    await finder.getByText("Let’s talk it through").waitFor()
    await finder.getByRole('button', { name: 'Household items' }).click()
    await finder.getByRole('slider').fill('8')
    await finder.getByText("An 8' × 20' vault").waitFor()
  })

  await step('category tabs filter the grid', async () => {
    const tabs = page.getByRole('group', { name: 'Filter units by type' })
    for (const [label, count] of [
      ['Commercial Warehouse', 4],
      ['Enclosed Boat & RV', 2],
      ['Self Storage Vaults', 1],
      ['Open Parking', 1],
      ['All', 8],
    ]) {
      await tabs.getByRole('button', { name: label, exact: true }).click()
      await page.waitForTimeout(600)
      assert.equal(await page.getByTestId('unit-list').locator('li').count(), count, label)
      await page.locator('#units').screenshot({ path: `${shots}${name}-units-${count}-${label.split(' ')[0]}.png` })
    }
  })

  await step('compare view', async () => {
    await page.getByRole('button', { name: 'Compare sizes' }).click()
    await page.waitForTimeout(600)
    assert.equal(await page.getByTestId('unit-list').locator('li').count(), 8)
    await page.locator('#units').screenshot({ path: `${shots}${name}-compare.png` })
    await page.getByRole('button', { name: 'Cards' }).click()
    await page.waitForTimeout(600)
  })

  await step('photo wall lightbox', async () => {
    await page.getByRole('button', { name: /View photo: Backing/ }).click()
    await dialog.getByText('Backing a center console').waitFor()
    await page.keyboard.press('ArrowRight')
    await dialog.getByText('Keypad at the entry gate').waitFor()
    await dialog.getByRole('button', { name: 'Next photo' }).click()
    await dialog.getByText('Motorhomes in open parking').waitFor()
    await page.waitForTimeout(400)
    await shot('lightbox')
    await dialog.getByRole('button', { name: 'Close' }).click()
    await dialog.waitFor({ state: 'detached' })
  })

  await step('reserve / waitlist form', async () => {
    await page.getByRole('button', { name: /Join the waitlist\s*: Commercial Warehouse, 14' × 45'/ }).click()
    assert.match(await dialog.getByLabel('Unit type needed').inputValue(), /14' × 45' or 50'/)
    await fill(dialog, 'sam@example.com')
    await dialog.getByRole('button', { name: 'Join the waitlist' }).click()
    await dialog.getByTestId('lead-result').waitFor()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await dialog.waitFor({ state: 'detached' })
  })

  await step('FAQ accordion', async () => {
    const q = page.getByRole('button', { name: 'Do the units have power?' })
    await q.click()
    assert.equal(await q.getAttribute('aria-expanded'), 'true')
    await page.getByText('additional power is available for an extra fee').waitFor({ state: 'visible' })
    await q.click()
    assert.equal(await q.getAttribute('aria-expanded'), 'false')
    await page.waitForTimeout(400)
    assert.equal(await page.getByText('additional power is available for an extra fee').isVisible(), false)
  })

  await step('footer inquiry form', async () => {
    const contact = page.locator('#contact')
    await fill(contact)
    await contact.getByLabel("What you’re storing or unit size").fill('28 ft travel trailer')
    await contact.getByRole('button', { name: 'Send request' }).click()
    await contact.getByTestId('lead-result').waitFor()
  })

  await step('assistant answers and captures a lead', async () => {
    await page.getByRole('button', { name: /^Ask/ }).click()
    const bot = page.getByRole('dialog', { name: 'Storage assistant' })
    await page.waitForTimeout(400)
    await shot('assistant')
    for (const [q, a] of [
      ['How tall are the doors?', /12' wide × 14' tall/],
      ['Is power available?', /lights and electricity/],
      ['Can I get in at 2am, 24/7?', /24 hours a day/],
      ['How much is a unit?', /quote it directly/],
      ['Do you repair engines?', /don’t have an answer/],
      ["Do you have a 14'x40' unit for my business?", /560 sq ft/],
    ]) {
      await bot.getByLabel('Ask a question').fill(q)
      await bot.getByRole('button', { name: 'Send question' }).click()
      await bot.locator('[role=log] p', { hasText: a }).last().waitFor()
    }
    assert.match(await bot.getByLabel('Unit type needed').inputValue(), /14' × 40'/)
    await page.waitForTimeout(700)
    await shot('assistant-answer')
    await fill(bot)
    await bot.getByRole('button', { name: 'Request a callback' }).click()
    await bot.getByTestId('lead-result').waitFor()
    await page.keyboard.press('Escape')
    await bot.waitFor({ state: 'detached' })
  })

  await step('no console errors, failed requests or bad responses', async () => assert.deepEqual(problems, [], problems.join('\n')))

  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForTimeout(800)
  await shot('full', { fullPage: true })
  await context.close()
}

// Admin shell in an unconfigured preview: honest setup screen on every route, no login form, no overflow.
for (const vp of [
  { name: 'admin-desktop', width: 1440, height: 900 },
  { name: 'admin-mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
]) {
  const { name, width, height, ...device } = vp
  const context = await browser.newContext({ viewport: { width, height }, ...device })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const problems = []
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !(m.text().includes('503') && expectedUnconfigured(503, m.location().url)) && problems.push(`console ${m.type()}: ${m.text()} (${m.location().url})`))
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('requestfailed', (r) => !/ERR_ABORTED/.test(r.failure()?.errorText) && problems.push(`request failed: ${r.url()}`))
  page.on('response', (r) => r.status() >= 400 && !expectedUnconfigured(r.status(), r.url()) && problems.push(`${r.status()}: ${r.url()}`))
  const step = async (label, fn) => {
    try {
      await fn()
      console.log(`  ok    ${label}`)
    } catch (e) {
      failed++
      console.log(`  FAIL  ${label}\n        ${e.message.split('\n').slice(0, 4).join('\n        ')}`)
    }
  }
  const shot = (n, opts) => page.screenshot({ path: `${shots}${name}-${n}.png`, ...opts })

  console.log(`\n${name} ${width}x${height}`)
  for (const route of ['admin', 'admin/login', 'admin/reservations']) {
    await step(`/${route} shows the honest “not connected” screen (no login form)`, async () => {
      await page.goto(`${url}${route}`, { waitUntil: 'load' })
      await page.getByRole('heading', { name: 'Connect the admin backend' }).waitFor()
      assert.equal(await page.locator('input[type="password"]').count(), 0)
      assert.equal(await page.getByRole('link', { name: 'Dashboard' }).count(), 0)
    })
  }
  await step('admin has no horizontal overflow', async () => {
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])
    assert.ok(sw <= cw, `scrollWidth ${sw} > ${cw}`)
  })
  await shot('not-configured')
  await step('no console errors, failed requests or bad responses', async () => assert.deepEqual(problems, [], problems.join('\n')))
  await context.close()
}

await browser.close()
await close()
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
