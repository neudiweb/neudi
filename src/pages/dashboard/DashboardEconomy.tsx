import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import {
  type BusinessRevenue,
  formatMoney,
  monthLabel,
  getBusinessRevenue,
} from '@/services/economyService';

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div
      className="rounded-3xl border p-5"
      style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
    >
      <p className="text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
        {label}
      </p>
      <p className="text-2xl font-bold mt-2 tabular-nums" style={{ color: 'var(--ed-ink)' }}>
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

export function DashboardEconomy() {
  const { businessId, role } = useAuth();
  const canAccess = role === 'OWNER' || role === 'ADMIN';

  const [revenue, setRevenue] = React.useState<BusinessRevenue | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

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

  const maxRevenue = Math.max(...(revenue?.by_month ?? []).map((m) => Number(m.revenue)), 1);
  const hasData = (revenue?.appointments_count ?? 0) > 0;

  return (
    <DashboardLayout currentTab="economy">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-6">
          <h1 className="text-2xl font-bold" style={{ color: 'var(--ed-ink)' }}>Economía</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ed-muted)' }}>
            Facturación de los turnos confirmados y completados.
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
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <StatCard label="Facturación" value={formatMoney(Number(revenue.total_revenue))} hint="total histórica" />
              <StatCard label="Turnos" value={String(revenue.appointments_count)} hint="confirmados y completados" />
              <StatCard label="Ticket promedio" value={formatMoney(Number(revenue.avg_ticket))} hint="por turno" />
              <StatCard
                label="Próximos"
                value={String(revenue.upcoming_count)}
                hint={`${formatMoney(Number(revenue.upcoming_revenue))} por venir`}
              />
            </div>

            {/* Monthly chart */}
            <div
              className="rounded-3xl border p-5 sm:p-6"
              style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
            >
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-sm font-bold" style={{ color: 'var(--ed-ink)' }}>Últimos 6 meses</h2>
                {hasData && (
                  <span className="text-xs" style={{ color: 'var(--ed-muted)' }}>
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
                  {revenue.by_month.map((m) => {
                    const value = Number(m.revenue);
                    const pct = value > 0 ? Math.max((value / maxRevenue) * 100, 6) : 2;
                    return (
                      <div key={m.month_key} className="flex-1 h-full flex flex-col items-center gap-2">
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

            {/* By service */}
            {revenue.by_service.length > 0 && (
              <div
                className="rounded-3xl border overflow-hidden"
                style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
              >
                <div className="px-5 sm:px-6 pt-5 pb-3">
                  <h2 className="text-sm font-bold" style={{ color: 'var(--ed-ink)' }}>Por servicio</h2>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr style={{ borderTop: '1px solid var(--ed-hairline)' }}>
                      <th className="text-left px-5 sm:px-6 py-2.5 text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                        Servicio
                      </th>
                      <th className="text-right px-3 py-2.5 text-[11px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                        Turnos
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
                        <td className="text-right px-5 sm:px-6 py-3 font-semibold tabular-nums" style={{ color: 'var(--ed-ink)' }}>
                          {formatMoney(Number(s.revenue))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <p className="text-xs leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
              Solo se cuentan turnos en estado confirmado o completado. Los turnos cancelados,
              expirados o rechazados no se incluyen.
            </p>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}