import { expect, test } from '@playwright/test'
import { PASSWORD, PEOPLE } from './settings.mjs'

const TEAM = '/workspaces/brightside'

// A person with a browser of their own. Any error a page throws, and anything
// the site's security rules refuse, fails the test.
async function open(browser, who, problems) {
  const context = await browser.newContext()
  await context.addInitScript(() => {
    localStorage.setItem('ontask-cookies-v1', 'necessary')
    localStorage.setItem('ontask-push-asked-v1', 'true')
  })
  const page = await context.newPage()
  page.on('pageerror', error => problems.push(`${who}: ${error.message}`))
  page.on('console', message => {
    if (/Content Security Policy/i.test(message.text()))
      problems.push(`${who}: ${message.text()}`)
  })
  await page.goto('/')
  const email = page.locator('input[type=email]')
  await expect(async () => {
    if (!(await email.isVisible()))
      await page.getByRole('button', { name: 'Sign in' }).first().click()
    await expect(email).toBeVisible({ timeout: 1000 })
  }).toPass()
  await email.fill(PEOPLE[who].email)
  await page.locator('input[type=password]').fill(PASSWORD)
  await page.locator('input[type=password]').press('Enter')
  await page.waitForURL('**/workspaces**')
  return page
}

let problems
test.beforeEach(() => {
  problems = []
})
test.afterEach(() => {
  expect(problems).toEqual([])
})

const row = (page, name) => page.getByRole('button', { name, exact: true })

test('a task is added, seen by the team, deleted and brought back', async ({
  browser,
}) => {
  const maya = await open(browser, 'maya', problems)
  const daniel = await open(browser, 'daniel', problems)
  await daniel.goto(`${TEAM}/tasks?view=list`)
  await maya.goto(`${TEAM}/tasks?new`)
  const form = maya.getByRole('dialog')
  await form.getByRole('textbox').first().fill('Order the cups')
  await form.locator('button[type=submit]').click()
  await expect(form).toBeHidden()

  await expect(row(daniel, 'Order the cups')).toBeVisible()

  await maya.goto(`${TEAM}/tasks?view=list`)
  await maya.getByLabel('Choose Order the cups').check()
  await maya.getByRole('button', { name: 'Delete' }).click()
  await maya.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row(daniel, 'Order the cups')).toBeHidden()
  await maya.getByRole('button', { name: 'Undo' }).click()
  await expect(row(daniel, 'Order the cups')).toBeVisible()
})

test('a client answers an approval and the team sees it', async ({
  browser,
}) => {
  const maya = await open(browser, 'maya', problems)
  const grace = await open(browser, 'grace', problems)
  await maya.goto(`${TEAM}/projects`)
  await maya
    .getByRole('link', { name: /Coffee app/ })
    .first()
    .click()
  await maya.getByRole('button', { name: 'Ask', exact: true }).click()
  const form = maya.getByRole('dialog')
  await form.getByRole('textbox').first().fill('The menu design')
  await form.locator('button[type=submit]').click()

  await grace.goto(`/projects/${maya.url().split('/projects/')[1]}`)
  await expect(grace.getByText('The menu design')).toBeVisible()
  await grace.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(maya.getByText('Answered by Grace Kim')).toBeVisible()

  // A client has no way into the workspace itself.
  await grace.goto(`${TEAM}/tasks`)
  await expect(grace.getByText('Order the cups')).toHaveCount(0)
})

test('a message reaches the other person and becomes a task', async ({
  browser,
}) => {
  const maya = await open(browser, 'maya', problems)
  const daniel = await open(browser, 'daniel', problems)
  for (const page of [maya, daniel]) {
    await page.goto(`${TEAM}/messages`)
    await page.getByText('General').first().click()
  }
  await maya.locator('textarea').last().fill('Call the printer today')
  await maya.locator('textarea').last().press('Enter')
  const message = daniel
    .getByRole('listitem')
    .filter({ hasText: 'Call the printer today' })
    .last()
  await expect(message).toBeVisible()
  await message.hover()
  await message.getByRole('button', { name: 'More' }).click()
  await daniel.getByRole('menuitem', { name: 'Make a task' }).click()
  await expect(
    daniel.getByRole('dialog').getByRole('textbox').first(),
  ).toHaveValue('Call the printer today')
})

test('the C key opens the form for a new task, but not while typing', async ({
  browser,
}) => {
  const maya = await open(browser, 'maya', problems)
  await maya.goto(`${TEAM}/projects`)
  await expect(maya.getByRole('heading', { name: 'Projects' })).toBeVisible()
  await maya.keyboard.press('c')
  const form = maya.getByRole('dialog')
  await expect(form).toBeVisible()
  await form.getByRole('textbox').first().fill('')
  await form.getByRole('textbox').first().pressSequentially('coffee')
  await expect(form.getByRole('textbox').first()).toHaveValue('coffee')
  await form.getByRole('button', { name: 'More options' }).click()
  await expect(form.getByText('Planned time')).toBeVisible()
})

test('a photo of oneself is added and shown to the team', async ({
  browser,
}) => {
  const maya = await open(browser, 'maya', problems)
  const daniel = await open(browser, 'daniel', problems)
  await maya.goto(`${TEAM}/members`)
  await maya
    .getByRole('button', { name: /Maya Chen/ })
    .first()
    .click()
  const panel = maya.getByRole('dialog')
  await panel
    .getByLabel('Your photo', { exact: true })
    .setInputFiles('public/icons/apple-touch-icon.png')
  await expect(maya.getByText('Photo saved.')).toBeVisible()
  const photo = page => page.locator('img[src*="/avatars/"]').first()
  await daniel.goto(`${TEAM}/members`)
  await expect(photo(daniel)).toBeVisible()
  await expect
    .poll(() => photo(daniel).evaluate(img => img.naturalWidth))
    .toBe(256)

  await panel.getByRole('button', { name: 'Change your photo' }).click()
  await maya.getByRole('button', { name: 'Remove photo' }).click()
  await expect(maya.getByText('Photo removed.')).toBeVisible()
  await daniel.reload()
  await expect(
    daniel.getByRole('heading', { name: 'Members', exact: true }),
  ).toBeVisible()
  await expect(photo(daniel)).toHaveCount(0)
})

test('the pages of a workspace open without asking the server', async ({
  browser,
}) => {
  const maya = await open(browser, 'maya', problems)
  await maya.goto(TEAM)
  const page = name =>
    maya.getByRole('heading', { name, exact: true, level: 1 })
  const menu = name =>
    maya.locator('aside').getByRole('button', { name, exact: true })
  await expect(page('Overview')).toBeVisible()
  // The files of the pages are loaded ahead.
  await maya.waitForLoadState('networkidle')
  const asked = []
  maya.on('request', request => {
    if (/[?&]_rsc=/.test(request.url()) || request.isNavigationRequest())
      asked.push(request.url())
  })

  for (const [name, path] of [
    ['Tasks', '/tasks'],
    ['Members', '/members'],
    ['Settings', '/settings'],
    ['Projects', '/projects'],
  ]) {
    await menu(name).click()
    await expect(page(name)).toBeVisible()
    expect(new URL(maya.url()).pathname).toBe(TEAM + path)
  }
  await maya
    .getByRole('link', { name: /Coffee app/ })
    .first()
    .click()
  await expect(page('Coffee app')).toBeVisible()

  await maya.goBack()
  await expect(page('Projects')).toBeVisible()
  await maya.goBack()
  await expect(page('Settings')).toBeVisible()
  await maya.goForward()
  await menu('Overview').click()
  await expect(page('Overview')).toBeVisible()
  expect(asked).toEqual([])

  // The address is a real one.
  await menu('Tasks').click()
  await maya.reload()
  await expect(page('Tasks')).toBeVisible()
  await menu('Ideas').click()
  await expect(page('Ideas')).toBeVisible()
  await maya.goBack()
  await expect(page('Tasks')).toBeVisible()
})
