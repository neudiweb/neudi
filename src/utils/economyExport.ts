import {
  type BusinessTax,
  type RevenueDay,
  estimateTaxAmount,
} from '@/services/economyService';

/**
 * Exportaciones del resumen de Economía: CSV (Excel / Google Sheets),
 * Markdown y PDF (vía ventana de impresión del navegador → "Guardar como PDF").
 *
 * Convenciones es-AR:
 *  - CSV lleva BOM UTF-8 y separador ";" (Excel/Sheets en Argentina lo
 *    detectan bien) y decimales con coma.
 *  - Los montos van SIN símbolo "$" en las celdas numéricas (para que la
 *    hoja los trate como número); formatAr es el formateo de lectura.
 */

/** Número con formato es-AR (12345.6 → "12.345,60") para textos/PDF. */
export function formatAr(n: number, decimals = 2): string {
  return n.toLocaleString('es-AR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** Número "de hoja de cálculo": punto de miles, coma decimal, sin $ (CSV). */
function csvNum(n: number): string {
  return formatAr(Math.round(n * 100) / 100, 2);
}

function dateLabel(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export interface ExportTaxLine {
  name: string;
  pct: number;
  calc_kind: string;
  amount: number;
}

/** Líneas de impuestos estimadas sobre una base (facturación del período). */
export function buildTaxLines(base: number, taxes: BusinessTax[]): ExportTaxLine[] {
  return taxes.map((t) => ({
    name: t.name,
    pct: Number(t.pct),
    calc_kind: t.calc_kind,
    amount: estimateTaxAmount(base, t),
  }));
}

export interface ExportPayload {
  businessName: string;
  from: string;
  to: string;
  days: RevenueDay[];
  taxes: BusinessTax[];
}

/** Descarga un Blob con el nombre de archivo dado. */
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'negocio';
}

/**
 * CSV compatible con Excel y Google Sheets (es-AR): BOM + ";" + coma decimal.
 * Incluye encabezado, filas día a día, totales y el desglose de impuestos.
 */
export function exportCsv(payload: ExportPayload) {
  const { businessName, from, to, days, taxes } = payload;
  const lines: string[] = [];
  lines.push(`Resumen de facturación — ${businessName}`);
  lines.push(`Período;${from};${to}`);
  lines.push('');
  lines.push('Día;Facturación total;Sin no verificados;Verificado (cobrado);No verificados;Por cobrar;Turnos');
  for (const d of days) {
    const billed = Number(d.billed);
    const unverified = Number(d.unverified_total);
    lines.push([
      d.day,
      csvNum(billed),
      csvNum(billed - unverified),
      csvNum(Number(d.verified_total)),
      csvNum(unverified),
      csvNum(Number(d.pending)),
      Number(d.appointments_count),
    ].join(';'));
  }
  const tot = days.reduce(
    (acc, d) => {
      acc.billed += Number(d.billed);
      acc.verified += Number(d.verified_total);
      acc.unverified += Number(d.unverified_total);
      acc.pending += Number(d.pending);
      acc.turnos += Number(d.appointments_count);
      return acc;
    },
    { billed: 0, verified: 0, unverified: 0, pending: 0, turnos: 0 },
  );
  lines.push('');
  lines.push(`TOTAL;${csvNum(tot.billed)};${csvNum(tot.billed - tot.unverified)};${csvNum(tot.verified)};${csvNum(tot.unverified)};${csvNum(tot.pending)};${tot.turnos}`);
  if (taxes.length > 0) {
    lines.push('');
    lines.push(`Impuestos estimados (sobre la facturación total del período: ${csvNum(tot.billed)})`);
    lines.push('Impuesto;%Cálculo;Monto estimado');
    for (const t of buildTaxLines(tot.billed, taxes)) {
      lines.push([
        t.name,
        `${csvNum(t.pct)}%`,
        csvNum(t.amount),
      ].join(';'));
    }
    const taxTotal = buildTaxLines(tot.billed, taxes).reduce((s, t) => s + t.amount, 0);
    lines.push(`TOTAL IMPUESTOS;;${csvNum(taxTotal)}`);
  }
  const csv = '\uFEFF' + lines.join('\r\n');
  download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `facturacion-${slug(businessName)}-${from}-al-${to}.csv`);
}

/** Markdown: resumen total + sin no verificados + día a día + impuestos. */
export function exportMarkdown(payload: ExportPayload) {
  const { businessName, from, to, days, taxes } = payload;
  const tot = days.reduce(
    (acc, d) => {
      acc.billed += Number(d.billed);
      acc.verified += Number(d.verified_total);
      acc.unverified += Number(d.unverified_total);
      acc.pending += Number(d.pending);
      acc.turnos += Number(d.appointments_count);
      return acc;
    },
    { billed: 0, verified: 0, unverified: 0, pending: 0, turnos: 0 },
  );
  const md: string[] = [];
  md.push(`# Facturación — ${businessName}`);
  md.push('');
  md.push(`**Período:** ${from} al ${to}`);
  md.push('');
  md.push('## Resumen');
  md.push('');
  md.push('| Concepto | Monto |');
  md.push('| --- | ---: |');
  md.push(`| Facturación total | $${formatAr(tot.billed, 0)} |`);
  md.push(`| Sin contar no verificados | $${formatAr(tot.billed - tot.unverified, 0)} |`);
  md.push(`| Cobrado (verificado) | $${formatAr(tot.verified, 0)} |`);
  md.push(`| No verificados | $${formatAr(tot.unverified, 0)} |`);
  md.push(`| Por cobrar | $${formatAr(tot.pending, 0)} |`);
  md.push(`| Turnos | ${tot.turnos} |`);
  md.push('');
  md.push('## Día a día');
  md.push('');
  md.push('| Día | Facturación | Sin no verificados | Verificado | No verificados | Por cobrar | Turnos |');
  md.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const d of days) {
    const billed = Number(d.billed);
    const unverified = Number(d.unverified_total);
    md.push(
      `| ${dateLabel(d.day)} | $${formatAr(billed, 0)} | $${formatAr(billed - unverified, 0)} | $${formatAr(Number(d.verified_total), 0)} | $${formatAr(unverified, 0)} | $${formatAr(Number(d.pending), 0)} | ${Number(d.appointments_count)} |`,
    );
  }
  if (taxes.length > 0) {
    md.push('');
    md.push('## Impuestos estimados');
    md.push('');
    md.push(`Sobre la facturación total del período ($${formatAr(tot.billed, 0)}):`);
    md.push('');
    md.push('| Impuesto | % | Cálculo | Monto estimado |');
    md.push('| --- | ---: | --- | ---: |');
    for (const t of buildTaxLines(tot.billed, taxes)) {
      const kind = t.calc_kind === 'iva_incluido' ? 'IVA incluido (dentro del precio)' : 'Sobre el total';
      md.push(`| ${t.name} | ${formatAr(t.pct, 2)}% | ${kind} | $${formatAr(t.amount, 0)} |`);
    }
    const taxTotal = buildTaxLines(tot.billed, taxes).reduce((s, t) => s + t.amount, 0);
    md.push(`| **Total impuestos** | | | **$${formatAr(taxTotal, 0)}** |`);
  }
  md.push('');
  md.push(`> Generado por Neudi el ${new Date().toLocaleDateString('es-AR')}. Valores estimados según los impuestos cargados en Configuración.`);
  const text = md.join('\n');
  download(new Blob([text], { type: 'text/markdown;charset=utf-8' }), `facturacion-${slug(businessName)}-${from}-al-${to}.md`);
}

/**
 * PDF: arma una ventana imprimible con el resumen y dispara window.print().
 * El usuario elige "Guardar como PDF" en el diálogo de impresión — no
 * necesita librerías y el resultado es un PDF nativo prolijo.
 */
export function exportPdf(payload: ExportPayload) {
  const { businessName, from, to, days, taxes } = payload;
  const tot = days.reduce(
    (acc, d) => {
      acc.billed += Number(d.billed);
      acc.verified += Number(d.verified_total);
      acc.unverified += Number(d.unverified_total);
      acc.pending += Number(d.pending);
      acc.turnos += Number(d.appointments_count);
      return acc;
    },
    { billed: 0, verified: 0, unverified: 0, pending: 0, turnos: 0 },
  );
  const taxLines = buildTaxLines(tot.billed, taxes);
  const taxTotal = taxLines.reduce((s, t) => s + t.amount, 0);
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const rows = days
    .map((d) => {
      const billed = Number(d.billed);
      const unverified = Number(d.unverified_total);
      return `<tr><td>${dateLabel(d.day)}</td><td class="n">$${formatAr(billed, 0)}</td><td class="n">$${formatAr(billed - unverified, 0)}</td><td class="n">$${formatAr(Number(d.verified_total), 0)}</td><td class="n">$${formatAr(unverified, 0)}</td><td class="n">${Number(d.appointments_count)}</td></tr>`;
    })
    .join('');

  const taxRows = taxLines
    .map(
      (t) =>
        `<tr><td>${esc(t.name)} (${formatAr(t.pct, 2)}%)</td><td class="n">$${formatAr(t.amount, 0)}</td></tr>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Facturación ${esc(businessName)} — ${from} al ${to}</title>
<style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, sans-serif; color: #18181b; margin: 32px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .sub { color: #71717a; font-size: 13px; margin-bottom: 24px; }
  h2 { font-size: 15px; margin: 28px 0 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 7px 10px; border-bottom: 1px solid #e4e4e7; text-align: left; }
  th { background: #f4f4f5; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #52525b; }
  td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  tr.total td { font-weight: 700; border-top: 2px solid #18181b; }
  .cards { display: flex; gap: 12px; flex-wrap: wrap; }
  .card { flex: 1 1 160px; border: 1px solid #e4e4e7; border-radius: 12px; padding: 14px 16px; }
  .card .lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #71717a; font-weight: 700; }
  .card .val { font-size: 20px; font-weight: 700; margin-top: 6px; }
  .note { color: #71717a; font-size: 11px; margin-top: 24px; }
  @media print { body { margin: 12mm; } .card { break-inside: avoid; } }
</style>
</head>
<body>
<h1>Facturación — ${esc(businessName)}</h1>
<p class="sub">Período: ${from} al ${to} · Generado por Neudi el ${new Date().toLocaleDateString('es-AR')}</p>
<div class="cards">
  <div class="card"><div class="lbl">Facturación total</div><div class="val">$${formatAr(tot.billed, 0)}</div></div>
  <div class="card"><div class="lbl">Sin no verificados</div><div class="val">$${formatAr(tot.billed - tot.unverified, 0)}</div></div>
  <div class="card"><div class="lbl">Cobrado</div><div class="val">$${formatAr(tot.verified, 0)}</div></div>
  <div class="card"><div class="lbl">Por cobrar</div><div class="val">$${formatAr(tot.pending, 0)}</div></div>
</div>
<h2>Día a día</h2>
<table>
<thead><tr><th>Día</th><th class="n">Facturación</th><th class="n">Sin no verificados</th><th class="n">Verificado</th><th class="n">No verificados</th><th class="n">Turnos</th></tr></thead>
<tbody>${rows}
<tr class="total"><td>Total</td><td class="n">$${formatAr(tot.billed, 0)}</td><td class="n">$${formatAr(tot.billed - tot.unverified, 0)}</td><td class="n">$${formatAr(tot.verified, 0)}</td><td class="n">$${formatAr(tot.unverified, 0)}</td><td class="n">${tot.turnos}</td></tr>
</tbody>
</table>
${taxLines.length > 0 ? `<h2>Impuestos estimados (sobre $${formatAr(tot.billed, 0)})</h2>
<table>
<thead><tr><th>Impuesto</th><th class="n">Monto estimado</th></tr></thead>
<tbody>${taxRows}<tr class="total"><td>Total impuestos</td><td class="n">$${formatAr(taxTotal, 0)}</td></tr></tbody>
</table>` : ''}
<p class="note">Los impuestos son estimaciones según los porcentajes cargados en Configuración → Mis impuestos. "No verificados" = turnos que se completaron sin pago registrado.</p>
<script>window.onload = function () { window.focus(); window.print(); };</script>
</body>
</html>`;

  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) {
    alert('El navegador bloqueó la ventana de impresión. Permití las ventanas emergentes para este sitio.');
    return;
  }
  win.document.write(html);
  win.document.close();
}