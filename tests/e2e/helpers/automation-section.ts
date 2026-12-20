import { expect, type Locator, type Page } from '@playwright/test';

export type AutomationSection = 'Overview' | 'Context' | 'Rules' | 'Test' | 'Activity';

/** SectionNav renders a dropdown picker below Tailwind's md breakpoint (768px) and inline tabs at or above it. */
export function usesCompactAutomationNav(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 768;
}

export async function selectAutomationSection(
  page: Page,
  workspace: Locator,
  section: AutomationSection
): Promise<void> {
  if (!usesCompactAutomationNav(page)) {
    await workspace.getByRole('button', { name: section, exact: true }).click();
    return;
  }
  const menuItem = page.getByRole('menuitemradio', { name: section, exact: true });
  if (!(await menuItem.isVisible())) {
    await workspace.getByRole('button', { name: /^Automation section: / }).click();
  }
  await menuItem.click();
  await expect(
    workspace.getByRole('button', { name: `Automation section: ${section}`, exact: true })
  ).toBeVisible();
}
