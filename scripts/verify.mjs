/* End-to-end check of the production build. Run `npm run build` first, then `npm run verify`. */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { serve } from './server.mjs'

const shots = new URL('./.shots/', import.meta.url).pathname
mkdirSync(shots, { recursive: true })

process.env.ADMIN_PASSWORD ||= 'local-office-code'
process.env.SCHULTZ_INBOX_TOKEN ||= 'local-inbox-token'

const { url, close } = await serve()
const browser = await chromium.launch()
let failed = 0

for (const vp of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
]) {
  const { name, width, height, ...device } = vp
  const context = await browser.newContext({ viewport: { width, height }, ...device })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const problems = []
  page.on('console', (m) => {
    if (!['error', 'warning'].includes(m.type())) return
    if (m.type() === 'error' && /401/.test(m.text())) return
    problems.push(`console ${m.type()}: ${m.text()} (${m.location().url})`)
  })
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('requestfailed', (r) => !/ERR_ABORTED/.test(r.failure()?.errorText) && problems.push(`request failed: ${r.url()}`))
  page.on('response', (r) => {
    if (r.status() < 400) return
    if (r.status() === 401 && r.url().includes('/api/admin')) return
    problems.push(`${r.status()}: ${r.url()}`)
  })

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
    await dialog.getByText('We have your request.').waitFor()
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

  await step('Admin button opens the office sign-in', async () => {
    await page.goto(url, { waitUntil: 'load' })
    const admin = page.getByRole('link', { name: 'Admin' }).first()
    await admin.waitFor()
    assert.equal(await admin.isVisible(), true)
    await shot('admin-button')
    await admin.click()
    await page.getByLabel('Office sign-in code').waitFor()
    assert.match(page.url(), /\/admin\/?$/)
  })

  await step('office admin sign-in, saved requests, and Call/Email links', async () => {
    const phoneLead = await page.request.post(new URL('/api/leads', url).href, {
      data: {
        name: 'Riley Chen',
        contact: '281-555-0199',
        need: "14' × 40' commercial warehouse",
        details: 'Need power for tools',
        source: 'verify',
      },
    })
    assert.equal(phoneLead.status(), 200)
    const emailLead = await page.request.post(new URL('/api/leads', url).href, {
      data: {
        name: 'Jordan Hale',
        contact: 'jordan@example.com',
        need: 'Open parking for a 28 ft trailer',
        source: 'verify',
      },
    })
    assert.equal(emailLead.status(), 200)
    const chat = await page.request.post(new URL('/api/assistant', url).href, {
      data: { messages: [{ role: 'user', text: 'How tall are the doors?' }] },
    })
    assert.equal(chat.status(), 200)

    await page.goto(new URL('/admin', url).href, { waitUntil: 'load' })
    await page.getByLabel('Office sign-in code').waitFor()
    await shot('admin-login')
    await page.getByLabel('Office sign-in code').fill('wrong-code')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByText('That office sign-in code did not match.').waitFor()
    await page.getByLabel('Office sign-in code').fill(process.env.ADMIN_PASSWORD)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByRole('heading', { name: 'Sign-ups' }).waitFor()
    await page.getByText('Riley Chen').first().waitFor()
    await page.getByText("14' × 40' commercial warehouse").first().waitFor()
    await page.getByText('Jordan Hale').first().waitFor()
    const riley = page.locator('article', { hasText: 'Riley Chen' }).first()
    const jordan = page.locator('article', { hasText: 'Jordan Hale' }).first()
    assert.equal(await riley.getByRole('link', { name: 'Call' }).getAttribute('href'), 'tel:+12815550199')
    assert.equal(await jordan.getByRole('link', { name: 'Email' }).getAttribute('href'), 'mailto:jordan@example.com')
    await page.getByRole('heading', { name: 'Chat questions' }).waitFor()
    await page.getByText('Visitor: How tall are the doors?').first().waitFor()
    const html = await page.content()
    assert.equal(html.includes(process.env.ADMIN_PASSWORD), false)
    await shot('admin-list')
  })

  await step('inbox token page still opens saved requests', async () => {
    await page.goto(new URL('/inbox.html', url).href, { waitUntil: 'load' })
    await page.getByLabel('Inbox token').fill(process.env.SCHULTZ_INBOX_TOKEN)
    await page.getByRole('button', { name: 'Open inbox' }).click()
    await page.getByRole('heading', { name: 'Form requests' }).waitFor()
    await page.getByText('Riley Chen').first().waitFor()
    await shot('inbox')
  })

  await step('public site still loads after office pages', async () => {
    await page.goto(url, { waitUntil: 'load' })
    await page.getByRole('heading', { name: /Commercial Warehouse, Enclosed Boat/ }).waitFor()
    await page.getByRole('link', { name: 'Office inbox' }).waitFor()
    await page.getByRole('link', { name: 'Admin' }).first().waitFor()
  })

  await step('no console errors, failed requests or bad responses', async () => assert.deepEqual(problems, []))

  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForTimeout(800)
  await shot('full', { fullPage: true })
  await context.close()
}

await browser.close()
await close()
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
process.exit(failed ? 1 : 0)
