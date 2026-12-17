import { test, expect, type Page } from '@playwright/test';

// The + button from a tab: closing Add expense without saving goes back to where you were,
// not to the group it was going to be added to. Saving does take you to that group.
// Uses the demo data (?demo), which has several groups, so + first asks which group.
test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

// Activity's label changes to "Activity, new updates" when there is something new.
const tabButton = (page: Page, name: string) => page.locator(`.nav[aria-label^="${name}"]`);
const addSheet = (page: Page) => page.locator('[aria-labelledby="add-title"]');

async function openAdd(page: Page, group: string) {
  await page.getByRole('button', { name: 'Add expense', exact: true }).click();
  await page.getByRole('dialog', { name: 'Choose a group' }).getByRole('button', { name: group }).click();
  await expect(addSheet(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
});

test('closing with X from Friends returns to Friends', async ({ page }) => {
  await tabButton(page, 'Friends').click();
  await expect(page.getByRole('heading', { name: 'Friends', level: 1 })).toBeVisible();

  await openAdd(page, 'Indiranagar flat');
  await page.getByRole('button', { name: 'Close without saving' }).click();

  await expect(addSheet(page)).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Friends', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Indiranagar flat', level: 1 })).toHaveCount(0);
  await expect(tabButton(page, 'Friends')).toHaveClass(/\bon\b/);
});

test('closing with Escape from Activity returns to Activity', async ({ page }) => {
  await tabButton(page, 'Activity').click();
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();

  await openAdd(page, 'Office lunches');
  await page.keyboard.press('Escape');

  await expect(addSheet(page)).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Office lunches', level: 1 })).toHaveCount(0);
  await expect(tabButton(page, 'Activity')).toHaveClass(/\bon\b/);
});

test('closing from Home returns to Home, and Settle up does the same', async ({ page }) => {
  await openAdd(page, 'Coorg weekend');
  await page.getByRole('button', { name: 'Close without saving' }).click();
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'Settle up', exact: true }).click();
  await page.getByRole('dialog', { name: 'Choose a group' }).getByRole('button', { name: 'Indiranagar flat' }).click();
  await expect(page.getByRole('heading', { name: 'Settle up', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Indiranagar flat', level: 1 })).toHaveCount(0);
});

test('closing inside a group stays in that group', async ({ page }) => {
  await page.locator('.glist .grow', { hasText: 'Indiranagar flat' }).click();
  await expect(page.getByRole('heading', { name: 'Indiranagar flat', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: /^Add expense/ }).click();
  await expect(addSheet(page)).toBeVisible();
  await page.getByRole('button', { name: 'Close without saving' }).click();

  await expect(addSheet(page)).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Indiranagar flat', level: 1 })).toBeVisible();
});

test('browser Back while adding closes it for good', async ({ page }) => {
  await tabButton(page, 'Friends').click();
  await openAdd(page, 'Indiranagar flat');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Friends', level: 1 })).toBeVisible();

  // Opening a group afterwards must not bring the abandoned Add expense back.
  await tabButton(page, 'Home').click();
  await page.locator('.glist .grow', { hasText: 'Office lunches' }).click();
  await expect(page.getByRole('heading', { name: 'Office lunches', level: 1 })).toBeVisible();
  await expect(addSheet(page)).toHaveCount(0);
});

test('saving from a tab goes to the group the expense was added to', async ({ page }) => {
  await tabButton(page, 'Friends').click();
  await openAdd(page, 'Coorg weekend');
  await page.keyboard.type('250');
  await page.fill('input[aria-label="Description"]', 'Snacks');
  await page.locator('.save').click();

  await expect(addSheet(page)).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Coorg weekend', level: 1 })).toBeVisible();
  await expect(page.getByText('Snacks')).toBeVisible();
});
