// send-monthly-report — Informe mensual de turnos por negocio.
//
// Se invoca desde la base (cron neudi-monthly-reports, 050) o a mano con el
// secreto compartido en x-neudi-webhook-secret. Por cada negocio activo:
//  - arma los datos del mes que cerró (RPC get_monthly_report_data, 050),
//  - genera CSV (Google Sheets) + PDF (writer mínimo propio, sin deps),
//  - manda el mail por Resend al OWNER (email de auth.users; fallback
//    businesses.email) desde Neudi <informes@neudiweb.com>.
//
// Body opcional: { business_id?: string (solo ese negocio), test_email?: string
// (reemplaza el destinatario), dry_run?: boolean (no envía, devuelve resumen) }.
//
// Secrets: RESEND_API_KEY, NEUDI_WEBHOOK_SECRET. SUPABASE_URL y
// SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase. Desplegar con --no-verify-jwt.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WEBHOOK_SECRET = Deno.env.get("NEUDI_WEBHOOK_SECRET");
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const FROM = "Neudi <informes@neudiweb.com>";

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const STATUS_ES: Record<string, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmado",
  REQUIRES_DEPOSIT: "Con seña",
  REJECTED: "Rechazado",
  EXPIRED: "Expirado",
  CANCELLED: "Cancelado",
  COMPLETED: "Completado",
  NO_SHOW: "No asistió",
  DEPOSIT_EXPIRED: "Seña expirada",
};

const money = (n: number) =>
  "$" + Math.round(n).toLocaleString("es-AR");

// Base64 de bytes (Resend exige adjuntos base64).
function toB64(bytes: Uint8Array): string {
  let s = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode(...bytes.subarray(i, i + CH));
  }
  return btoa(s);
}

// Período = mes inmediatamente anterior, en la timezone del negocio.
// Devuelve fechas locales (YYYY-MM-01) de inicio y fin (exclusivo).
function prevMonthRange(tz: string): { start: string; end: string; label: string } {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const y = Number(get("year"));
  const m = Number(get("month"));
  // Fin = día 1 del mes actual (local). Inicio = día 1 del mes anterior.
  const endD = new Date(Date.UTC(y, m - 1, 1));
  const startD = new Date(Date.UTC(y, m - 2, 1));
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const label = new Intl.DateTimeFormat("es-AR", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(startD);
  return { start: fmt(startD), end: fmt(endD), label };
}

// ---------- CSV ----------
function csvCell(v: string | number | null): string {
  const s = v == null ? "" : String(v);
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCsv(rows: any[]): string {
  const header = [
    "Fecha", "Hora", "Cliente", "Teléfono", "Servicio(s)", "Estado",
    "Facturado", "Cobrado MP", "Cobrado manual", "Método(s)", "Devolución",
  ];
  const lines = [header.join(",")];
  for (const r of rows) {
    const d = new Date(r.start_at);
    const services = (r.services ?? [])
      .map((s: any) => s.name)
      .join(" + ");
    lines.push([
      csvCell(d.toLocaleDateString("es-AR")),
      csvCell(d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false })),
      csvCell(r.customer_name),
      csvCell(r.customer_phone),
      csvCell(services),
      csvCell(STATUS_ES[r.status] ?? r.status),
      csvCell(Math.round(r.billed)),
      csvCell(Math.round(r.mp_collected)),
      csvCell(Math.round(r.manual_collected)),
      csvCell(r.methods),
      csvCell(Math.round(r.refunded)),
    ].join(","));
  }
  // BOM para que Excel/Sheets detecte UTF-8.
  return "\uFEFF" + lines.join("\r\n");
}

// ---------- PDF mínimo (Helvetica, WinAnsi) ----------
// Mapea los caracteres del español a bytes Latin-1/WinAnsi.
function toWinAnsiBytes(s: string): Uint8Array {
  const map: Record<string, number> = {
    á: 0xe1, é: 0xe9, í: 0xed, ó: 0xf3, ú: 0xfa, ü: 0xfc, ñ: 0xf1,
    Á: 0xc1, É: 0xc9, Í: 0xcd, Ó: 0xd3, Ú: 0xda, Ü: 0xdc, Ñ: 0xd1,
    '«': 0xab, '»': 0xbb, '–': 0x2d, '—': 0x2d, '…': 0x2e,
  };
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp < 128) out.push(cp);
    else if (map[ch] != null) out.push(map[ch]);
    else if (cp >= 0xa0 && cp <= 0xff) out.push(cp); // Latin-1 directo
    else out.push(0x3f); // "?" para el resto
  }
  return new Uint8Array(out);
}

function pdfEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

class Pdf {
  private pages: string[] = [];
  private cur = "";
  private y = 0;
  private readonly pageH = 842;
  private readonly margin = 50;

  private newPage() {
    if (this.cur) this.pages.push(this.cur);
    this.cur = "";
    this.y = this.pageH - this.margin;
  }

  line(text: string, opts: { size?: number; bold?: boolean; indent?: number; gap?: number } = {}) {
    const size = opts.size ?? 10;
    const font = opts.bold ? "/F2" : "/F1";
    const lh = size + 4;
    if (this.y - lh < this.margin) this.newPage();
    this.y -= lh;
    const x = this.margin + (opts.indent ?? 0);
    this.cur += `BT ${font} ${size} Tf ${x} ${this.y} Td (${pdfEscape(text)}) Tj ET\n`;
  }

  rule() {
    if (this.y - 8 < this.margin) this.newPage();
    this.y -= 6;
    this.cur += `${this.margin} ${this.y} m ${595 - this.margin} ${this.y} l S\n`;
  }

  render(): Uint8Array {
    this.newPage();
    const enc = new TextEncoder();
    // Objetos numerados en orden de emisión: 1 catalog, 2 pages, 3 F1, 4 F2,
    // luego por página: page + content stream.
    type Obj = Uint8Array;
    const objs: Obj[] = [];
    const pageIds: number[] = [];
    let n = 5;
    for (const p of this.pages) {
      const pageId = n++;
      const contentId = n++;
      pageIds.push(pageId);
      objs.push(enc.encode(
        `${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\n`,
      ));
      const stream = toWinAnsiBytes(p);
      const head = enc.encode(`${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n`);
      const tail = enc.encode(`\nendstream\nendobj\n`);
      const merged = new Uint8Array(head.length + stream.length + tail.length);
      merged.set(head, 0); merged.set(stream, head.length); merged.set(tail, head.length + stream.length);
      objs.push(merged);
    }
    const ordered = [
      enc.encode(`1 0 obj << /Type /Catalog /Pages 2 0 R >>\n`),
      enc.encode(`2 0 obj << /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>\n`),
      enc.encode(`3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n`),
      enc.encode(`4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\n`),
      ...objs,
    ];

    const chunks: Uint8Array[] = [enc.encode("%PDF-1.4\n")];
    const offsets: number[] = [];
    let pos = chunks[0].length;
    for (const o of ordered) {
      offsets.push(pos);
      chunks.push(o);
      pos += o.length;
    }
    const xrefPos = pos;
    const count = 4 + pageIds.length * 2;
    let xref = `xref\n0 ${count + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) {
      xref += off.toString().padStart(10, "0") + " 00000 n \n";
    }
    chunks.push(enc.encode(xref + `trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`));
    const total = chunks.reduce((a, c) => a + c.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}

function buildPdf(businessName: string, period: string, rows: any[], totals: any): Uint8Array {
  const pdf = new Pdf();
  pdf.line("Informe mensual de turnos", { size: 18, bold: true });
  pdf.line(businessName, { size: 13, bold: true });
  pdf.line(`Período: ${period}`, { size: 10 });
  pdf.rule();

  const t = totals;
  pdf.line("Resumen", { size: 12, bold: true });
  pdf.line(`Turnos: ${t.total}   ·   Completados: ${t.completed}   ·   Confirmados: ${t.confirmed}`);
  pdf.line(`No asistió: ${t.no_show}   ·   Cancelados/rechazados: ${t.cancelled}   ·   Expirados: ${t.expired}   ·   Pendientes: ${t.pending}`);

  const billed = rows.reduce((a, r) => a + (r.billed ?? 0), 0);
  const mp = rows.reduce((a, r) => a + (r.mp_collected ?? 0), 0);
  const manual = rows.reduce((a, r) => a + (r.manual_collected ?? 0), 0);
  const refunded = rows.reduce((a, r) => a + (r.refunded ?? 0), 0);
  pdf.line(`Facturado: ${money(billed)}   ·   Cobrado MP: ${money(mp)}   ·   Cobrado manual: ${money(manual)}`);
  if (refunded > 0) pdf.line(`Devoluciones: ${money(refunded)}`);
  pdf.rule();

  pdf.line("Detalle", { size: 12, bold: true });
  for (const r of rows) {
    const d = new Date(r.start_at);
    const fecha = d.toLocaleDateString("es-AR");
    const hora = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });
    const services = (r.services ?? []).map((s: any) => s.name).join(" + ");
    const estado = STATUS_ES[r.status] ?? r.status;
    const cobrado = (r.mp_collected ?? 0) + (r.manual_collected ?? 0);
    pdf.line(`${fecha} ${hora}  ${r.customer_name ?? "-"}  ·  ${services || "-"}  ·  ${estado}  ·  ${money(cobrado)}`, { size: 9 });
  }
  if (rows.length === 0) pdf.line("Sin turnos en el período.", { size: 10 });

  pdf.line(`Generado por Neudi — ${new Date().toLocaleDateString("es-AR")}`, { size: 8 });
  return pdf.render();
}

// ---------- Mail ----------
function buildHtml(businessName: string, period: string, rows: any[], totals: any): string {
  const t = totals;
  const billed = rows.reduce((a, r) => a + (r.billed ?? 0), 0);
  const mp = rows.reduce((a, r) => a + (r.mp_collected ?? 0), 0);
  const manual = rows.reduce((a, r) => a + (r.manual_collected ?? 0), 0);
  const li = (s: string) => `<li style="margin:2px 0">${s}</li>`;
  return `<div style="font-family:Arial,sans-serif;color:#18181b">
  <h2 style="margin:0 0 4px">Informe mensual — ${businessName}</h2>
  <p style="margin:0 0 12px;color:#71717a">Período: ${period}</p>
  <ul>
    ${li(`Turnos: <b>${t.total}</b>`)}
    ${li(`Completados: ${t.completed} · Confirmados: ${t.confirmed}`)}
    ${li(`No asistió: <b>${t.no_show}</b> · Cancelados/rechazados: ${t.cancelled} · Expirados: ${t.expired} · Pendientes: ${t.pending}`)}
    ${li(`Facturado: <b>${money(billed)}</b>`)}
    ${li(`Cobrado MP: ${money(mp)} · Cobrado manual: ${money(manual)}`)}
  </ul>
  <p>Adjuntamos el detalle del mes en <b>CSV</b> (abrible directo en Google Sheets) y <b>PDF</b>.</p>
  <p style="color:#a1a1aa;font-size:12px">Enviado automáticamente por Neudi el día 1 de cada mes.</p>
</div>`;
}

// ---------- Handler ----------
Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }
  const secret = req.headers.get("x-neudi-webhook-secret");
  if (!WEBHOOK_SECRET || !secret || secret !== WEBHOOK_SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!RESEND_API_KEY) {
    return new Response("Falta RESEND_API_KEY", { status: 500 });
  }

  let body: { business_id?: string; test_email?: string; dry_run?: boolean; period?: { start: string; end: string } } = {};
  try { body = await req.json(); } catch { /* body vacío opcional */ }

  // Negocios a procesar.
  let bizQuery = supabase.from("businesses").select("id, name, timezone, email, is_active");
  if (body.business_id) bizQuery = bizQuery.eq("id", body.business_id);
  else bizQuery = bizQuery.eq("is_active", true);
  const { data: businesses, error: bizErr } = await bizQuery;
  if (bizErr) return new Response(`Error consultando negocios: ${bizErr.message}`, { status: 500 });
  if (!businesses?.length) return Response.json({ sent: 0, message: "Sin negocios" });

  const results: any[] = [];
  for (const biz of businesses) {
    const tz = biz.timezone || "America/Argentina/Buenos_Aires";
    // period opcional (solo para pruebas): { start: 'YYYY-MM-01', end: 'YYYY-MM-01' }.
    const range = body.period?.start && body.period?.end
      ? { start: body.period.start, end: body.period.end }
      : prevMonthRange(tz);
    const { start, end } = range;
    const label = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", month: "long", year: "numeric" })
      .format(new Date(start + "T00:00:00Z"));

    // Destinatario: OWNER del negocio (email de auth.users); fallback businesses.email.
    let to: string | null = null;
    const { data: owner } = await supabase
      .from("business_members")
      .select("user_id")
      .eq("business_id", biz.id)
      .eq("role", "OWNER")
      .limit(1)
      .maybeSingle();
    if (owner?.user_id) {
      const { data: u } = await supabase.auth.admin.getUserById(owner.user_id);
      to = u?.user?.email ?? null;
    }
    if (!to) to = biz.email;
    if (body.test_email) to = body.test_email;

    const { data: report, error: repErr } = await supabase.rpc("get_monthly_report_data", {
      p_business_id: biz.id,
      p_tz: tz,
      p_start: start,
      p_end: end,
    });
    if (repErr) {
      results.push({ business: biz.name, error: repErr.message });
      continue;
    }
    const rows = report?.rows ?? [];
    const totals = report?.totals ?? {};
    const csv = buildCsv(rows);
    const pdf = buildPdf(biz.name, label, rows, totals);
    const html = buildHtml(biz.name, label, rows, totals);
    const slug = (biz.name || "negocio").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
    const monthKey = start.slice(0, 7);

    if (body.dry_run) {
      results.push({ business: biz.name, to, period: label, rows: rows.length, dry_run: true });
      continue;
    }
    if (!to) {
      results.push({ business: biz.name, error: "Sin destinatario (OWNER sin email)" });
      continue;
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FROM,
        to: [to],
        subject: `Informe mensual de turnos — ${biz.name} (${label})`,
        html,
        attachments: [
          { filename: `neudi-${slug}-${monthKey}.csv`, content: toB64(new TextEncoder().encode(csv)) },
          { filename: `neudi-${slug}-${monthKey}.pdf`, content: toB64(pdf) },
        ],
      }),
    });
    const resBody = await res.text();
    results.push({
      business: biz.name, to, period: label, rows: rows.length,
      ok: res.ok, resend: res.ok ? "sent" : resBody,
    });
  }

  return Response.json({ sent: results.filter((r) => r.ok).length, results });
});