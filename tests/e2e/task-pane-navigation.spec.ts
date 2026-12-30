import { expect, test } from '@playwright/test';

test('keeps task details in the side pane between My Day and All Tasks', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    localStorage.setItem('mc_priority_wizard_dismissed', 'true');
  });
  await page.goto('/today');
  const date = await page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  });
  const response = await page.request.get(`/api/my-day?date=${date}`);
  expect(response.ok()).toBeTruthy();
  const { items } = await response.json() as {
    items: Array<{ taskId: string; title: string; status: string }>;
  };
  const task = items.find((item) => item.status !== 'done' && item.status !== 'cancelled');
  expect(task, 'My Day must contain an active task').toBeDefined();
  if (!task) return;

  await page.getByText(task.title, { exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByRole('button', { name: 'Expand task details' })).toBeVisible({ timeout: 20_000 });
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('link', { name: 'All Tasks' }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/all-tasks' && url.searchParams.get('taskId') === task.taskId);
  await expect(page.getByRole('button', { name: 'Expand task details' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: task.title, exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Task details:/ })).toHaveCount(0);

  await nav.getByRole('link', { name: /My Day/ }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/today' && url.searchParams.get('taskId') === task.taskId);
  await expect(page.getByRole('button', { name: 'Expand task details' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Close task detail' }).click();
  await nav.getByRole('link', { name: 'All Tasks' }).click();
  await expect(page).toHaveURL(/\/all-tasks$/);
  await expect(page.getByRole('button', { name: 'Expand task details' })).toHaveCount(0);
});
