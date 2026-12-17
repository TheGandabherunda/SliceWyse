import { test, expect } from '@playwright/test';

// First run on a phone-sized screen: welcome, choose a name, land on Home, open the You tab.
test.use({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });

test('a new person can start using SliceWyse', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { name: /Split bills with friends/ })).toBeVisible();
  await page.getByRole('button', { name: 'Get started' }).click();

  await page.fill('#display-name-input', 'Asha');
  await page.click('button[type="submit"]');

  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  await page.getByRole('button', { name: 'You', exact: true }).click();
  await expect(page.getByTestId('npub')).toHaveText(/^npub1[02-9ac-hj-np-z]{58}$/);

  // About moved from You to Settings when the two were split.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByText('About SliceWyse')).toBeVisible();
});
