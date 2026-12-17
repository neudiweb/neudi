// Capturas de secciones de agenda.neudiweb.com para la landing de neudiweb.com.
// Uso: node landing/shots.mjs  (requiere playwright + chromium instalado)
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = 'https://agenda.neudiweb.com';
const OUT = new URL('./assets/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
mkdirSync(OUT, { recursive: true });
const BIZ = '673b1f80-6e83-4699-842a-4a5447a46f6a';

const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-AR' });
const page = await ctx.newPage();

// Pre-cargar negocio seleccionado (si la UI lo pide, ya está resuelto)
await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
await page.evaluate((biz) => {
  localStorage.setItem('selectedBusinessId', biz);
  sessionStorage.setItem('selectedBusinessId', biz);
}, BIZ);

// Login
await page.fill('input[type="email"]', 'nneejjii1996@gmail.com');
await page.fill('input[type="password"]', '123123');
await page.press('input[type="password"]', 'Enter');
await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 20000 }).catch(() => {});
await page.waitForTimeout(1500);

const shots = [
  ['/agenda', 'agenda'],
  ['/economy', 'economy'],
  ['/clients', 'clients'],
  ['/services', 'services'],
  ['/team', 'team'],
  ['/settings', 'settings'],
];
for (const [path, name] of shots) {
  await page.goto(BASE + path, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(1200);
  await page.screenshot({ path: OUT + `app-${name}.png` });
  console.log('ok', name, page.url());
}

// Página pública de reserva (sin sesión: contexto nuevo)
const pub = await ctx.browser().newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'es-AR' });
const pp = await pub.newPage();
await pp.goto(BASE + '/neudiweb-test', { waitUntil: 'networkidle' }).catch(() => {});
await pp.waitForTimeout(1200);
await pp.screenshot({ path: OUT + 'public-booking.png' });
console.log('ok public', pp.url());

await browser.close();
console.log('DONE');