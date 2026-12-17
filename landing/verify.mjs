import { chromium } from 'playwright';
const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
const file = 'file:///' + process.cwd().replace(/\\/g, '/') + '/landing/index.html';

// Desktop: hero + secciones clave
const d = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const p = await d.newPage();
await p.goto(file, { waitUntil: 'networkidle' });
await p.waitForTimeout(800);
await p.screenshot({ path: 'landing/assets/v-hero.png' });
for (const [id, name] of [['#trabajos', 'v-neudi'], ['#servicios', 'v-recorrido'], ['#proceso', 'v-apps'], ['#contacto', 'v-medida']]) {
  await p.evaluate((s) => document.querySelector(s).scrollIntoView(), id);
  await p.waitForTimeout(900);
  await p.screenshot({ path: `landing/assets/${name}.png` });
}

// Mobile
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const mp = await m.newPage();
await mp.goto(file, { waitUntil: 'networkidle' });
await mp.waitForTimeout(800);
await mp.screenshot({ path: 'landing/assets/v-mobile.png' });
await browser.close();
console.log('DONE');