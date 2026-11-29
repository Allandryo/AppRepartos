import { test, expect } from '@playwright/test';

test.describe('Repartos Dentales — Salud, PWA y Login', () => {
  test('GET /api/health responde 200 ok', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.status()).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.service).toBe('repartos-dentales');
  });

  test('sirve manifest.json y /sw.js con Cache-Control no-cache', async ({ request }) => {
    const manifestRes = await request.get('/manifest.json');
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    expect(swRes.headers()['cache-control']).toContain('no-cache');
    const swText = await swRes.text();
    expect(swText).toContain("addEventListener('push'");
    expect(swText).toContain("addEventListener('notificationclick'");
  });

  test('pantalla /login renderiza controles accesibles y valida campos vacíos', async ({
    page,
  }) => {
    await page.goto('/login');

    await expect(page.getByRole('heading', { name: 'Repartos Dentales' })).toBeVisible();

    const emailInput = page.getByLabel('Correo electrónico');
    const passwordInput = page.getByLabel('Contraseña');
    await expect(emailInput).toHaveAttribute('type', 'email');
    await expect(emailInput).toHaveAttribute('autocomplete', 'email');
    await expect(passwordInput).toHaveAttribute('type', 'password');

    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.locator('.alert[role="alert"]')).toContainText(
      'Introduce tu correo y contraseña'
    );
  });

  test('muestra aviso de cuenta desactivada con ?error=inactivo', async ({ page }) => {
    await page.goto('/login?error=inactivo');
    await expect(page.locator('.alert[role="alert"]')).toContainText('desactivada');
  });

  test('en móvil 360px no produce desbordamiento horizontal en /login', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/login');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(overflow).toBe(false);
  });
});
