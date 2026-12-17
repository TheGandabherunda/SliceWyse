import { test, expect, type Page } from '@playwright/test';

// Cards float: light mode uses a soft glow in the accent colour; dark and black use a white
// "lifted" glow (light on the top edge, a faint glow under the card). Checks the real computed
// shadows on the Home balance card, the group list and the bottom bar, in both palettes.
test.use({ viewport: { width: 393, height: 852 } });

type Scheme = 'light' | 'dark' | 'black';

async function openHome(page: Page, palette: string, scheme: Scheme) {
  await page.addInitScript(
    ([p, s]) => localStorage.setItem('slicewyse.appearance', JSON.stringify({ palette: p, scheme: s })),
    [palette, scheme],
  );
  await page.emulateMedia({ colorScheme: scheme === 'light' ? 'light' : 'dark' });
  await page.goto('/?demo');
  await expect(page.locator('.glist')).toBeVisible();
}

const shadowOf = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => getComputedStyle(el).boxShadow);

const cards = ['.glist', 'section.card', '.navbar'];

for (const [palette, accentRgb] of [
  ['terracotta', 'rgba(178, 90, 60'],
  ['teal', 'rgba(15, 118, 110'],
] as const) {
  test(`light ${palette}: cards glow in the accent colour`, async ({ page }) => {
    await openHome(page, palette, 'light');
    for (const sel of cards) {
      const s = await shadowOf(page, sel);
      expect(s, `${sel} shadow`).toContain(accentRgb);
      expect(s, `${sel} shadow`).not.toContain('rgba(255, 255, 255');
    }
  });
}

for (const scheme of ['dark', 'black'] as const) {
  for (const palette of ['terracotta', 'teal']) {
    test(`${scheme} ${palette}: cards are lifted with a white glow, no accent glow`, async ({ page }) => {
      await openHome(page, palette, scheme);
      for (const sel of cards) {
        const s = await shadowOf(page, sel);
        expect(s, `${sel} shadow`).toMatch(/rgba\(255, 255, 255, 0\.1[47]\) 0px 1px 0px 0px inset/);
        expect(s, `${sel} shadow`).toMatch(/rgba\(255, 255, 255, 0\.(09|11)\) 0px 14px 26px -14px/);
        expect(s, `${sel} shadow`).not.toMatch(/rgba\((178, 90, 60|15, 118, 110|229, 142, 107)/);
      }
    });
  }
}
