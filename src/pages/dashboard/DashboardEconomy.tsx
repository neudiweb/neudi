import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import {
  type BusinessRevenue,
  formatMoney,
  monthLabel,
  getBusinessRevenue,
} from '@/services/economyService';

const compactMoney = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Textos de ayuda ("?") de cada métrica, en lenguaje claro. */
const HELP_CONTENT: Record<string, { title: string; body: string }> = {
  facturacion: {
    title: 'Facturación',
    body: 'Suma teórica de los precios de los servicios de tus turnos confirmados y completados desde que usás la app. No registra pagos ni descuentos: es una referencia, no tu contabilidad real.',
  },
  cobrado: {
    title: 'Cobrado',
    body: 'Plata efectivamente recibida: pagos por Mercado Pago ya acreditados + los cobros en efectivo o transferencia que registres en cada turno. A diferencia de la Facturación (que es teórica), este número es tu caja real.',
  },
  turnos: {
    title: 'Turnos',
    body: 'Cantidad de turnos en estado confirmado o completado registrados en la app.',
  },
  ticket: {
    title: 'Ticket promedio',
    body: 'La facturación total dividida por la cantidad de turnos: lo que vale en promedio cada turno.',
  },
  proximos: {
    title: 'Próximos',
    body: 'Turnos futuros ya confirmados o completados: la facturación teórica que viene.',
  },
  mejorMes: {
    title: 'Mejor mes',
    body: 'El mes con mayor facturación teórica de los últimos 6 meses.',
  },
  promedioMes: {
    title: 'Promedio mensual',
    body: 'El promedio de facturación teórica por mes en los últimos 6 meses.',
  },
  meses: {
    title: 'Últimos 6 meses',
    body: 'Facturación teórica mes a mes. Cada barra es un mes; su valor exacto y cantidad de turnos aparecen al apoyar el cursor (o tocar) la barra.',
  },
  distribucion: {
    title: 'Distribución por servicio',
    body: 'Porción que representa cada servicio dentro de la facturación total. Si hay más de 5 servicios, los más chicos se agrupan en "Otros".',
  },
  porServicio: {
    title: 'Por servicio',
    body: 'Facturación teórica y cantidad de reservas de cada servicio, ordenado de mayor a menor facturación. "Part." es su porcentaje del total.',
  },
};

function HelpButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Qué es "${label}"? Ayuda de la sección Economía`}
      title={`Qué es "${label}"?`}
      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 transition-opacity hover:opacity-70"
      style={{ border: '1px solid var(--ed-hairline)', color: 'var(--ed-muted)', background: 'var(--ed-surface)' }}
    >
      ?
    </button>
  );
}

function StatCard({
  label,
  value,
  hint,
  help,
  onHelp,
}: {
  label: string;
  value: string;
  hint?: string;
  help?: string;
  onHelp: (key: string) => void;
}) {
  return (
    <div
      className="rounded-3xl border p-4 sm:p-5 min-w-0"
      style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <p
          className="text-[10px] sm:text-[11px] font-bold uppercase tracking-widest truncate"
          style={{ color: 'var(--ed-muted)' }}
        >
          {label}
        </p>
        {help && <HelpButton label={label} onClick={() => onHelp(help)} />}
      </div>
      <p
        className="font-bold mt-2 tabular-nums"
        style={{ color: 'var(--ed-ink)', fontSize: 'clamp(1.15rem, 4.8vw, 1.5rem)', lineHeight: 1.2 }}
      >
        {value}
      </p>
      {hint && (
        <p className="text-xs mt-1" style={{ color: 'var(--ed-muted)' }}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** Colores de la tortita: tintes del acento del tema (se adaptan a cada tema). */
const SEG_TINTS = [100, 76, 56, 38, 24];
function segColor(i: number): string {
  const tint = SEG_TINTS[Math.min(i, SEG_TINTS.length - 1)];
  return `color-mix(in srgb, var(--color-accent-fill) ${tint}%, var(--ed-surface))`;
}
const OTHERS_COLOR = 'color-mix(in srgb, var(--ed-muted) 45%, var(--ed-surface))';

interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

function DonutChart({
  segments,
  centerLabel,
  centerValue,
}: {
  segments: DonutSegment[];
  centerLabel: string;
  centerValue: string;
}) {
  const total = segments.reduce((s, d) => s + d.value, 0);
  const R = 40;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="relative w-36 h-36 sm:w-44 sm:h-44 shrink-0">
      <svg
        viewBox="0 0 100 100"
        className="w-full h-full -rotate-90"
        role="img"
        aria-label={`Distribución de la facturación por servicio. ${centerLabel}: ${centerValue}`}
      >
        <circle cx="50" cy="50" r={R} fill="none" stroke="var(--ed-surface-hover)" strokeWidth="13" />
        {total > 0 &&
          segments.map((d) => {
            const frac = d.value / total;
            const dash = Math.max(frac * C - 1.2, 0.4);
            const offset = -(acc * C);
            acc += frac;
            return (
              <circle
                key={d.label}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                stroke={d.color}
                strokeWidth="13"
                strokeDasharray={`${dash} ${C - dash}`}
                strokeDashoffset={offset}
              />
            );
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
        <span className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
          {centerLabel}
        </span>
        <span className="text-base sm:text-lg font-bold tabular-nums" style={{ color: 'var(--ed-ink)' }}>
          {centerValue}
        </span>
      </div>
    </div>
  );
}

export function DashboardEconomy() {
  const { businessId, role } = useAuth();
  const canAccess = role === 'OWNER' || role === 'ADMIN';

  const [revenue, setRevenue] = React.useState<BusinessRevenue | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [helpKey, setHelpKey] = React.useState<string | null>(null);

  // El gesto de "back" del sistema cierra el modal de ayuda.
  useModalBackGesture(helpKey !== null, () => setHelpKey(null));

  React.useEffect(() => {
    if (!canAccess || !businessId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { revenue: data, error: err } = await getBusinessRevenue(businessId);
      if (cancelled) return;
      setRevenue(data);
      setError(err ?? null);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [canAccess, businessId]);

  // Gate: solo OWNER y ADMIN ven Economía (la RPC también lo valida en la BD).
  if (!canAccess) {
    return (
      <DashboardLayout currentTab="economy">
        <div className="max-w-md mx-auto text-center py-20">
          <div
            className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-5"
            style={{ background: 'var(--ed-surface-hover)', color: 'var(--ed-muted)' }}
          >
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--ed-ink)' }}>Sin acceso</h1>
          <p className="text-sm mt-2 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
            La sección Economía está disponible solo para el propietario y los administradores del negocio.
          </p>
        </div>
      </DashboardLayout>
    );
  }

  const months = revenue?.by_month ?? [];
  const maxRevenue = Math.max(...months.map((m) => Number(m.revenue)), 1);
  const hasData = (revenue?.appointments_count ?? 0) > 0;

  const bestMonth = months.length
    ? months.reduce((best, m) => (Number(m.revenue) > Number(best.revenue) ? m : best), months[0])
    : null;
  const avgMonthly = months.length
    ? months.reduce((s, m) => s + Number(m.revenue), 0) / months.length
    : 0;

  const totalServiceRevenue = (revenue?.by_service ?? []).reduce((s, x) => s + Number(x.revenue), 0);
  const pctOfService = (v: number) =>
    totalServiceRevenue > 0 ? Math.round((Number(v) / totalServiceRevenue) * 100) : 0;

  // Tortita: top 5 servicios + "Otros" (todos tintes del acento del tema).
  const donutSegments = React.useMemo(() => {
    const sorted = [...(revenue?.by_service ?? [])].sort((a, b) => Number(b.revenue) - Number(a.revenue));
    const top = sorted.slice(0, 5).map((s, i) => ({
      label: s.name,
      value: Number(s.revenue),
      color: segColor(i),
    }));
    const rest = sorted.slice(5).reduce((sum, s) => sum + Number(s.revenue), 0);
    if (rest > 0) top.push({ label: 'Otros', value: rest, color: OTHERS_COLOR });
    return top;
  }, [revenue]);

  return (
    <DashboardLayout currentTab="economy">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-4">
          <h1 className="text-2xl font-bold" style={{ color: 'var(--ed-ink)' }}>Economía</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ed-muted)' }}>
            Tu facturación (teórica) y la plata efectivamente cobrada.
          </p>
        </div>

        {/* Disclaimer — corto y claro */}
        <div
          className="flex items-start gap-2.5 rounded-2xl px-4 py-3 mb-6 text-sm ed-fade-in"
          style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5" aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 16v-4M12 8h.01" />
          </svg>
          <p className="leading-relaxed">
            <strong style={{ color: 'var(--ed-ink)' }}>Facturación teórica + cobros reales:</strong> la
            facturación suma los precios de los turnos confirmados y completados. Lo <strong style={{ color: 'var(--ed-ink)' }}>cobrado</strong> es
            la plata que efectivamente recibiste (Mercado Pago + efectivo/transferencia que registres en cada turno).
          </p>
        </div>

        {loading ? (
          <div className="flex justify-center py-20">
            <LoadingSpinner size="lg" />
          </div>
        ) : error ? (
          <div className="text-center py-20 text-sm" style={{ color: 'var(--ed-muted)' }}>
            {error}
          </div>
        ) : !revenue ? null : (
          <div className="space-y-6">
            {/* Stat cards */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
              <StatCard label="Facturación" value={formatMoney(Number(revenue.total_revenue))} hint="total histórica" help="facturacion" onHelp={setHelpKey} />
              <StatCard label="Cobrado" value={formatMoney(Number(revenue.collected_revenue ?? 0))} hint="plata recibida de verdad" help="cobrado" onHelp={setHelpKey} />
              <StatCard label="Turnos" value={String(revenue.appointments_count)} hint="confirmados y completados" help="turnos" onHelp={setHelpKey} />
              <StatCard label="Ticket promedio" value={formatMoney(Number(revenue.avg_ticket))} hint="por turno" help="ticket" onHelp={setHelpKey} />
              <StatCard
                label="Próximos"
                value={String(revenue.upcoming_count)}
                hint={`${formatMoney(Number(revenue.upcoming_revenue))} por venir`}
                help="proximos"
                onHelp={setHelpKey}
              />
              <StatCard
                label="Mejor mes"
                value={bestMonth ? formatMoney(Number(bestMonth.revenue)) : '—'}
                hint={bestMonth ? monthLabel(bestMonth.month_key) : undefined}
                help="mejorMes"
                onHelp={setHelpKey}
              />
              <StatCard
                label="Promedio mensual"
                value={formatMoney(avgMonthly)}
                hint="últimos 6 meses"
                help="promedioMes"
                onHelp={setHelpKey}
              />
            </div>

            {/* Monthly chart */}
            <div
              className="rounded-3xl border p-5 sm:p-6"
              style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
            >
              <div className="flex items-center justify-between gap-2 mb-5">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-sm font-bold truncate" style={{ color: 'var(--ed-ink)' }}>Últimos 6 meses</h2>
                  <HelpButton label="Últimos 6 meses" onClick={() => setHelpKey('meses')} />
                </div>
                {hasData && (
                  <span className="text-xs shrink-0" style={{ color: 'var(--ed-muted)' }}>
                    máx {formatMoney(maxRevenue)}
                  </span>
                )}
              </div>

              {!hasData ? (
                <p className="text-sm py-8 text-center" style={{ color: 'var(--ed-muted)' }}>
                  Todavía no hay turnos facturados. Cuando confirmes o completes turnos, acá vas a ver la facturación mes a mes.
                </p>
              ) : (
                <div className="flex items-end gap-2 sm:gap-3 h-44">
                  {months.map((m) => {
                    const value = Number(m.revenue);
                    const pct = value > 0 ? Math.max((value / maxRevenue) * 100, 6) : 2;
                    return (
                      <div key={m.month_key} className="flex-1 h-full flex flex-col items-center gap-2 min-w-0">
                        <div className="flex-1 w-full flex items-end justify-center">
                          <div
                            className="w-full max-w-[44px] rounded-t-lg transition-all"
                            style={{
                              height: `${pct}%`,
                              background: value > 0 ? 'var(--color-accent-fill)' : 'var(--ed-surface-hover)',
                            }}
                            title={`${monthLabel(m.month_key)}: ${formatMoney(value)} · ${m.appointments_count} turnos`}
                          />
                        </div>
                        <span className="text-[10px] font-semibold capitalize" style={{ color: 'var(--ed-muted)' }}>
                          {monthLabel(m.month_key)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Distribución por servicio (tortita) */}
            {donutSegments.length > 0 && (
              <div
                className="rounded-3xl border p-5 sm:p-6"
                style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
              >
                <div className="flex items-center gap-2 mb-5">
                  <h2 className="text-sm font-bold truncate" style={{ color: 'var(--ed-ink)' }}>Distribución por servicio</h2>
                  <HelpButton label="Distribución por servicio" onClick={() => setHelpKey('distribucion')} />
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-5 sm:gap-8">
                  <DonutChart
                    segments={donutSegments}
                    centerLabel="Total"
                    centerValue={compactMoney.format(totalServiceRevenue)}
                  />
                  <ul className="flex-1 w-full space-y-2.5 min-w-0">
                    {donutSegments.map((d) => (
                      <li key={d.label} className="flex items-center gap-2.5 text-sm min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: d.color }} />
                        <span className="flex-1 truncate" style={{ color: 'var(--ed-ink-soft)' }}>
                          {d.label}
                        </span>
                        <span className="text-xs tabular-nums shrink-0" style={{ color: 'var(--ed-muted)' }}>
                          {pctOfService(d.value)}%
                        </span>
                        <span className="text-sm font-semibold tabular-nums shrink-0" style={{ color: 'var(--ed-ink)', minWidth: '5.5rem', textAlign: 'right' }}>
                          {formatMoney(d.value)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {/* Por servicio */}
            {revenue.by_service.length > 0 && (
              <div
                className="rounded-3xl border overflow-hidden"
                style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
              >
                <div className="px-4 sm:px-6 pt-5 pb-3 flex items-center gap-2">
                  <h2 className="text-sm font-bold truncate" style={{ color: 'var(--ed-ink)' }}>Por servicio</h2>
                  <HelpButton label="Por servicio" onClick={() => setHelpKey('porServicio')} />
                </div>

                {/* Móvil: lista compacta (la tabla se corta a 360px) */}
                <ul className="sm:hidden">
                  {revenue.by_service.map((s, idx) => (
                    <li
                      key={s.name}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                      style={idx > 0 ? { borderTop: '1px solid var(--ed-hairline)' } : undefined}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate" style={{ color: 'var(--ed-ink)' }}>
                          {s.name}
                        </p>
                        <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                          {s.times_booked} {s.times_booked === 1 ? 'turno' : 'turnos'} · {pctOfService(s.revenue)}%
                        </p>
                      </div>
                      <p className="text-sm font-semibold tabular-nums shrink-0" style={{ color: 'var(--ed-ink)' }}>
                        {formatMoney(Number(s.revenue))}
                      </p>
                    </li>
                  ))}
                </ul>

                {/* Desktop: tabla con porcentaje del total */}
                <table className="hidden sm:table w-full text-sm">
                  <thead>
                    <tr style={{ borderTop: '1px solid var(--ed-hairline)' }}>
                      <th className="text-left px-5 sm:px-6 py-2.5 text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                        Servicio
                      </th>
                      <th className="text-right px-3 py-2.5 text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                        Turnos
                      </th>
                      <th className="text-right px-3 py-2.5 text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                        Part.
                      </th>
                      <th className="text-right px-5 sm:px-6 py-2.5 text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                        Facturación
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {revenue.by_service.map((s, idx) => (
                      <tr key={s.name} style={idx > 0 ? { borderTop: '1px solid var(--ed-hairline)' } : undefined}>
                        <td className="px-5 sm:px-6 py-3 font-medium truncate max-w-[220px]" style={{ color: 'var(--ed-ink)' }}>
                          {s.name}
                        </td>
                        <td className="text-right px-3 py-3 tabular-nums" style={{ color: 'var(--ed-ink-soft)' }}>
                          {s.times_booked}
                        </td>
                        <td className="text-right px-3 py-3 tabular-nums" style={{ color: 'var(--ed-ink-soft)' }}>
                          {pctOfService(s.revenue)}%
                        </td>
                        <td className="text-right px-5 sm:px-6 py-3 font-semibold tabular-nums" style={{ color: 'var(--ed-ink)' }}>
                          {formatMoney(Number(s.revenue))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal de ayuda */}
      {helpKey && HELP_CONTENT[helpKey] && (
        <Modal
          backdropClassName="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
          onBackdropClick={() => setHelpKey(null)}
          panelClassName="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[60] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-sm"
          role="dialog"
          ariaModal
        >
          <div
            className="help-scroll rounded-3xl p-6 max-h-[85vh] overflow-y-auto"
            style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline)' }}
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <h3 className="text-base font-bold" style={{ color: 'var(--ed-ink)' }}>
                {HELP_CONTENT[helpKey].title}
              </h3>
              <button
                type="button"
                onClick={() => setHelpKey(null)}
                className="w-8 h-8 flex items-center justify-center rounded-xl shrink-0"
                style={{ color: 'var(--ed-muted)' }}
                aria-label="Cerrar ayuda"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--ed-ink-soft)' }}>
              {HELP_CONTENT[helpKey].body}
            </p>
          </div>
        </Modal>
      )}
    </DashboardLayout>
  );
}