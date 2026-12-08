import { expect, test, type Page } from '@playwright/test';

/**
 * Scenario A through the real UI: Solcertain lead → contact/property → assignment → opportunity →
 * contract → Closed Won → closed_won event delivered (to the MOCK receiver) → reconciliation row.
 * Synthetic data only. Requires the seeded demo tenant (pnpm db:seed).
 */
const ADMIN = { email: 'admin@sunbelt.example', password: process.env.SEED_DEMO_PASSWORD ?? 'SolarOS-demo-2026!' };
const run = Date.now().toString(36);
const leadId = `lp_e2e_${run}`;

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Work email').fill(ADMIN.email);
  await page.getByLabel('Password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: /Good (morning|afternoon|evening)/ })).toBeVisible();
}

test('Scenario A — Solcertain lead to Closed Won with partner submission', async ({ page }) => {
  await login(page);

  // 1–4: create a Solcertain lead with its original external ID; contact + property created, auto-assigned
  await page.goto('/leads?new=1');
  const dialog = page.getByRole('dialog', { name: 'New lead' });
  await dialog.getByLabel('First name').fill('E2E');
  await dialog.getByLabel('Last name').fill(`Homeowner ${run}`);
  await dialog.getByLabel('Email').fill(`e2e.${run}@example.com`);
  await dialog.getByLabel('Street').fill('123 Test Solar Way');
  await dialog.getByLabel('City').fill('Gainesville');
  await dialog.getByLabel('State').fill('FL');
  await dialog.getByLabel('ZIP').fill('32607');
  await dialog.getByLabel('Lead provider').selectOption({ label: 'Solcertain' });
  await dialog.getByLabel('Provider lead ID').fill(leadId);
  await dialog.getByRole('button', { name: 'Create lead' }).click();
  await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
  await expect(page.getByText(leadId, { exact: true })).toBeVisible();

  // 5: convert to opportunity
  await page.getByRole('button', { name: 'Convert to opportunity' }).click();
  await expect(page).toHaveURL(/\/opportunities\/[0-9a-f-]{36}$/);

  // 7: record and sign a contract (8.4 kW DC, $28,500.00)
  await page.getByRole('button', { name: 'New contract' }).click();
  const contract = page.getByRole('dialog', { name: 'New contract' });
  await contract.getByLabel('System size (kW DC)').fill('8.4');
  await contract.getByLabel('Contract value (USD)').fill('28500.00');
  await contract.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Mark signed' }).click();
  await page.getByRole('dialog', { name: 'Mark contract signed' }).getByRole('button', { name: 'Mark signed' }).click();
  await expect(page.getByText('Signed', { exact: true }).first()).toBeVisible();

  // 8–9: Closed Won (formal event) → durable integration event
  await page.getByRole('button', { name: 'Mark Closed Won' }).click();
  const won = page.getByRole('dialog', { name: 'Mark Closed Won' });
  await expect(won.getByText('8.40 kW (8,400 W)')).toBeVisible();
  await won.getByRole('button', { name: 'Confirm Closed Won' }).click();
  await expect(page.getByText('Closed Won recorded')).toBeVisible();

  // 10–12: delivered by the worker; external event id recorded (mock receiver, clearly labelled)
  await expect(async () => {
    await page.reload();
    await expect(page.getByText('Solcertain · Closed Won')).toBeVisible();
    await expect(page.getByText(/event mock_evt_/)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });

  // 13: reconciliation row
  await page.goto('/reconciliation');
  await expect(page.getByRole('cell', { name: leadId })).toBeVisible();
});

test('Tenant isolation — another tenant cannot open this tenant’s records', async ({ browser }) => {
  const a = await browser.newPage();
  await login(a);
  await a.goto('/opportunities?view=table');
  // wait for real data (not loading skeleton rows) before opening a record
  await a.getByRole('row').filter({ hasText: /CRM-\d+/ }).first().click();
  await expect(a).toHaveURL(/\/opportunities\/[0-9a-f-]{36}$/);
  const dealUrl = a.url();

  const b = await browser.newPage();
  await b.goto('/login');
  await b.getByLabel('Work email').fill('admin@northwind.example');
  await b.getByLabel('Password').fill(ADMIN.password);
  await b.getByRole('button', { name: 'Continue' }).click();
  await expect(b.getByRole('heading', { name: /Good/ })).toBeVisible();
  await b.goto(dealUrl);
  await expect(b.getByText('Opportunity unavailable')).toBeVisible();
});
