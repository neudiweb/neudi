import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { useBusiness } from '@/hooks/useBusiness';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { getTodayInTimezone, formatTimeInTimezone } from '@/utils/dateTime';
import {
  type BusinessRevenue,
  type BusinessCashClose,
  type CashCloseRefund,
  type BusinessTax,
  type RevenueDay,
  type RevenueReport,
  formatMoney,
  monthLabel,
  getBusinessRevenue,
  getBusinessCashClose,
  markRefundReintegrated,
  getBusinessTaxes,
  getRevenueReport,
  sumDays,
} from '@/services/economyService';
import { exportCsv, exportMarkdown, exportPdf, buildTaxLines, formatAr } from '@/utils/economyExport';

/**
 * Economía v2 — dos secciones:
 *   1) Contabilidad: resumen diario / semanal / mensual de la facturación
 *      (RPC get_business_revenue_report), con la cifra "sin no verificados"
 *      al lado, impuestos estimados (Configuración → Mis impuestos) y
 *      descargas PDF / CSV (Excel y Google Sheets) / Markdown. Debajo, el
 *      cierre de caja del día con "A devolver".
 *   2) Estadísticas: stat cards, gráfico de 6 meses, distribución por
 *      servicio y tabla por servicio (lo de antes, rediseñado).
 */

/** Semana argentina: arranca el lunes. */
function startOfWeek(d: Date): Date {
  const x = new Date(d);
  const dow = (x.getDay() + 6) % 7; // lunes = 0
  x.setDate(x.getDate() - dow);
  return x;
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Rango [desde, hasta] ISO del período. */
function periodRange(key: PeriodKey, today: Date): { from: string; to: string } {
  if (key === 'day') return { from: isoDate(today), to: isoDate(today) };
  if (key === 'week') return { from: isoDate(startOfWeek(today)), to: isoDate(today) };
  // mes: del día 1 al final del mes actual
  const from = new Date(today.getFullYear(), today.getMonth(), 1);
  const to = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  return { from: isoDate(from), to: isoDate(to) };
}

type PeriodKey = 'day' | 'week' | 'month';

const PERIOD_META: Record<PeriodKey, { label: string; sub: string }> = {
  day: { label: 'Hoy', sub: 'facturación del día' },
  week: { label: 'Semana', sub: 'desde el lunes' },
  month: { label: 'Mes', sub: 'desde el día 1' },
};

interface PeriodTotals {
  billed: number;
  sinNoVerificados: number;
  verified: number;
  unverified: number;
  pending: number;
  turnos: number;
}

function periodTotals(days: RevenueDay[], key: PeriodKey): PeriodTotals {
  const today = isoDate(new Date());
  if (key === 'day') {
    return sumDays(days, (d) => d.day === today) as PeriodTotals;
  }
  if (key === 'week') {
    const from = isoDate(startOfWeek(new Date()));
    return sumDays(days, (d) => d.day >= from && d.day <= today) as PeriodTotals;
  }
  const monthPrefix = today.slice(0, 7);
  return sumDays(days, (d) => d.day.startsWith(monthPrefix)) as PeriodTotals;
}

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
  cierreCaja: {
    title: 'Cierre de caja',
    body: 'La plata de un día, discriminada por cómo se pagó: tarjeta de crédito, débito, otros pagos de Mercado Pago, efectivo (con lo que entregó el cliente y el vuelto que se dio) y transferencia. Agrupa por día de turno, así que si cargás un pago después, el cierre de ese día se actualiza solo. Si un turno se completó solo por el sistema y nadie registró pago, aparece discriminado como "no verificado": se suma al total pero no tenemos registro real de esa plata. En cuanto lo cobres desde la agenda, pasa a su categoría. Además, la sección "💸 A devolver" lista la plata que cobraste y hay que reintegrar: turnos cancelados que ya tenían pago y sobrepagos cuando modificás un turno a un servicio más barato. Cuando devolvés, tocá "Ya reintegré" y sale de la lista (queda registrado en el historial).',
  },
  resumenPeriodo: {
    title: 'Resumen del período',
    body: 'Facturación acumulada del período (hoy, la semana —desde el lunes— o el mes —desde el día 1—). "Sin no verificados" le saca los turnos que se completaron solos sin ningún pago registrado: es la facturación con registro real. "Cobrado" es la plata que efectivamente entró (Mercado Pago acreditado + efectivo/transferencia que registres). "Por cobrar" son los turnos que no tienen ningún pago registrado todavía.',
  },
  impuestos: {
    title: 'Impuestos estimados',
    body: 'Cuánto pagarías de impuesto sobre la facturación del período, según los porcentajes que cargás una vez en Configuración → Mis impuestos. "IVA incluido" (ej. IVA 21%) se saca DE DENTRO del precio: sobre $10.000 son $1.736. "Sobre el total" (ej. tasa municipal 2%) se aplica ENCIMA: sobre $10.000 son $200. Son estimaciones: tus impuestos reales dependen de tu situación fiscal.',
  },
  ganancia: {
    title: 'Ganancia total',
    body: 'La facturación del período ya restada de los impuestos estimados. "Sin impuesto" es la facturación tal cual la muestra la app; "Con impuesto" es lo que te quedaría después de restarle los impuestos que cargaste en Configuración → Mis impuestos. Se calcula solo, sobre el período que elijas.',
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

/** Fila del cierre de caja: etiqueta a la izquierda, monto a la derecha. */
function CashRow({
  label,
  value,
  sub,
  muted,
}: {
  label: string;
  value: string;
  sub?: string;
  muted?: boolean;
}) {
  return (
    <div
      className="flex items-baseline justify-between gap-3 py-2.5"
      style={{ borderTop: '1px solid var(--ed-hairline)' }}
    >
      <div className="min-w-0">
        <p
          className="text-sm font-medium truncate"
          style={{ color: muted ? 'var(--ed-muted)' : 'var(--ed-ink-soft)' }}
        >
          {label}
        </p>
        {sub && (
          <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
            {sub}
          </p>
        )}
      </div>
      <p
        className="text-sm font-semibold tabular-nums shrink-0"
        style={{ color: 'var(--ed-ink)' }}
      >
        {value}
      </p>
    </div>
  );
}

/**
 * Cierre de caja del día: la plata de los turnos de ese día discriminada por
 * forma de pago (crédito / débito / otros MP / efectivo con vuelto /
 * transferencia), más los turnos que se completaron solos SIN pago
 * registrado ("no verificados": se suman al total pero sin registro real).
 * Lee mp_payments y manual_payments en vivo: al registrar un pago desde la
 * agenda, este cierre se actualiza solo.
 */
function CashCloseSection({
  day,
  onDayChange,
  timezone,
  cashClose,
  loading,
  error,
  onHelp,
  onGoToAppointment,
  onRefunded,
}: {
  day: string; // 'YYYY-MM-DD'
  onDayChange: (day: string) => void;
  timezone: string;
  cashClose: BusinessCashClose | null;
  loading: boolean;
  error: string | null;
  onHelp: () => void;
  onGoToAppointment: (appointmentId: string) => void;
  /** Se dispara tras registrar una devolución ("Ya reintegré") para recargar. */
  onRefunded: () => void;
}) {
  const todayStr = getTodayInTimezone(timezone);
  const dayLabel = React.useMemo(() => {
    const d = new Date(`${day}T12:00:00`);
    if (Number.isNaN(d.getTime())) return day;
    const label = d.toLocaleDateString('es-AR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }, [day]);

  const amberTint = 'color-mix(in srgb, #f59e0b 12%, var(--ed-surface))';
  const amberBorder = 'color-mix(in srgb, #f59e0b 40%, var(--ed-surface))';

  const cc = cashClose;
  const categories = cc
    ? [
        { label: 'Tarjeta crédito', cat: cc.credit },
        { label: 'Tarjeta débito', cat: cc.debit },
        { label: 'Otros pagos Mercado Pago', cat: cc.mp_other },
        { label: 'Transferencia', cat: cc.transfer },
      ].filter((c) => Number(c.cat.total) > 0)
    : [];
  const hasCash = !!cc && Number(cc.cash.net) !== 0;
  const hasPending = !!cc && Number(cc.pending) > 0;
  const hasUnverified = !!cc && cc.unverified_count > 0;
  const isEmptyDay = !!cc && Number(cc.billed) === 0;
  const refunds = cc?.to_refund ?? [];
  const hasRefunds = refunds.length > 0;

  // "Ya reintegré": registra la devolución (app_refunds) y recarga el cierre.
  const [refundBusyId, setRefundBusyId] = React.useState<string | null>(null);
  const [refundError, setRefundError] = React.useState<string | null>(null);
  const handleRefunded = async (r: CashCloseRefund) => {
    setRefundBusyId(r.appointment_id);
    setRefundError(null);
    const { success, error } = await markRefundReintegrated(
      r.appointment_id,
      Number(r.pending),
      r.kind === 'overpay' ? 'overpay' : 'cancelled',
    );
    setRefundBusyId(null);
    if (!success) {
      setRefundError(error ?? 'No pudimos registrar la devolución.');
      return;
    }
    onRefunded();
  };

  return (
    <div
      className="rounded-3xl border p-5 sm:p-6"
      style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
    >
      {/* Encabezado + selector de día */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-sm font-bold truncate" style={{ color: 'var(--ed-ink)' }}>
            Cierre de caja
          </h2>
          <HelpButton label="Cierre de caja" onClick={onHelp} />
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={day}
            onChange={(e) => e.target.value && onDayChange(e.target.value)}
            aria-label="Día del cierre de caja"
            className="rounded-xl px-3 py-1.5 text-sm tabular-nums"
            style={{
              background: 'var(--ed-surface-hover)',
              border: '1px solid var(--ed-hairline)',
              color: 'var(--ed-ink)',
            }}
          />
          {day !== todayStr && (
            <button
              type="button"
              onClick={() => onDayChange(todayStr)}
              className="rounded-xl px-3 py-1.5 text-sm font-semibold"
              style={{
                background: 'color-mix(in srgb, var(--color-accent-fill) 15%, var(--ed-surface))',
                color: 'var(--color-accent-fill)',
                border: '1px solid var(--ed-hairline)',
              }}
            >
              Hoy
            </button>
          )}
        </div>
      </div>
      <p className="text-xs capitalize mb-4" style={{ color: 'var(--ed-muted)' }}>
        {dayLabel} · agrupado por día del turno
      </p>

      {loading ? (
        <div className="flex justify-center py-10">
          <LoadingSpinner size="md" />
        </div>
      ) : error ? (
        <p className="text-sm py-6 text-center" style={{ color: 'var(--ed-muted)' }}>
          {error}
        </p>
      ) : !cc ? null : (
        <>
          {/* Resumen: las dos cifras pedidas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl p-4" style={{ background: 'var(--ed-surface-hover)' }}>
              <p
                className="text-[10px] font-bold uppercase tracking-widest"
                style={{ color: 'var(--ed-muted)' }}
              >
                Saldo total del día
              </p>
              <p
                className="text-xl font-bold tabular-nums mt-1"
                style={{ color: 'var(--ed-ink)' }}
              >
                {formatMoney(Number(cc.billed))}
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--ed-muted)' }}>
                todo lo facturado, verificado o no
              </p>
            </div>
            <div className="rounded-2xl p-4" style={{ background: 'var(--ed-surface-hover)' }}>
              <p
                className="text-[10px] font-bold uppercase tracking-widest"
                style={{ color: 'var(--ed-muted)' }}
              >
                Sin contar los no verificados
              </p>
              <p
                className="text-xl font-bold tabular-nums mt-1"
                style={{ color: 'var(--ed-ink)' }}
              >
                {formatMoney(Number(cc.total_sin_no_verificados))}
              </p>
              <p className="text-xs mt-1" style={{ color: 'var(--ed-muted)' }}>
                {Number(cc.unverified_total) > 0
                  ? `le saca ${formatMoney(Number(cc.unverified_total))} sin registro real`
                  : 'ningún turno sin registro real'}
              </p>
            </div>
          </div>

          {isEmptyDay ? (
            <p className="text-sm py-6 text-center" style={{ color: 'var(--ed-muted)' }}>
              No hay turnos este día.
            </p>
          ) : (
            <div className="mt-3">
              {categories.length === 0 && !hasCash && (
                <p className="text-sm py-4 text-center" style={{ color: 'var(--ed-muted)' }}>
                  Todavía no se registró ningún pago para los turnos de este día.
                </p>
              )}
              {categories.map((c) => (
                <CashRow
                  key={c.label}
                  label={c.label}
                  value={formatMoney(Number(c.cat.total))}
                  sub={`${c.cat.count} ${c.cat.count === 1 ? 'turno' : 'turnos'}`}
                />
              ))}
              {hasCash && (
                <CashRow
                  label="Efectivo"
                  value={formatMoney(Number(cc.cash.net))}
                  sub={`entregó ${formatMoney(Number(cc.cash.handed))} · vuelto ${formatMoney(
                    Number(cc.cash.change),
                  )} · ${cc.cash.count} ${cc.cash.count === 1 ? 'turno' : 'turnos'}`}
                />
              )}
              {hasPending && (
                <CashRow
                  label="Por cobrar"
                  value={formatMoney(Number(cc.pending))}
                  sub="turnos sin ningún pago registrado"
                  muted
                />
              )}
            </div>
          )}

          {/* Completó solo, sin pago registrado */}
          {hasUnverified && (
            <div
              className="rounded-2xl p-4 mt-4"
              style={{ background: amberTint, border: `1px solid ${amberBorder}` }}
            >
              <div className="flex items-center gap-2">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0"
                  aria-hidden="true"
                >
                  <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <path d="M12 9v4M12 17h.01" />
                </svg>
                <p className="text-sm font-bold" style={{ color: 'var(--ed-ink)' }}>
                  Completó solo, sin pago registrado
                </p>
              </div>
              <p
                className="text-xs mt-1.5 leading-relaxed"
                style={{ color: 'var(--ed-ink-soft)' }}
              >
                {cc.unverified_count === 1
                  ? '1 turno se completó solo, sin que nadie registre pago'
                  : `${cc.unverified_count} turnos se completaron solos, sin que nadie registre pago`}
                :{' '}
                <strong style={{ color: 'var(--ed-ink)' }}>
                  {formatMoney(Number(cc.unverified_total))}
                </strong>
                . Debería estar cobrado, pero no tenemos registro real.
              </p>
              <ul className="mt-3 space-y-1.5">
                {cc.unverified_appointments.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => onGoToAppointment(a.id)}
                      className="w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-opacity hover:opacity-80"
                      style={{
                        background: 'var(--ed-surface)',
                        border: '1px solid var(--ed-hairline)',
                      }}
                    >
                      <span
                        className="text-sm font-semibold truncate"
                        style={{ color: 'var(--ed-ink)' }}
                      >
                        {formatTimeInTimezone(a.start_at, timezone)} hs · {a.customer_name}
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span
                          className="text-sm font-bold tabular-nums"
                          style={{ color: 'var(--ed-ink)' }}
                        >
                          {formatMoney(Number(a.total))}
                        </span>
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          style={{ color: 'var(--ed-muted)' }}
                          aria-hidden="true"
                        >
                          <path d="M9 18l6-6-6-6" />
                        </svg>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-xs mt-2.5 leading-relaxed" style={{ color: 'var(--ed-ink-soft)' }}>
                Tocá un turno para abrirlo en la agenda y registrar el pago: al hacerlo sale de esta lista y pasa a su
                categoría — el cierre se actualiza solo.
              </p>
            </div>
          )}

          {/* 💸 A DEVOLVER: plata que entró y hay que reintegrar — turnos
              cancelados con pago y sobrepagos (saldo a favor) del día. */}
          {hasRefunds && (
            <div
              className="rounded-2xl p-4 mt-4"
              style={{
                background: 'color-mix(in srgb, #E11D48 8%, var(--ed-surface))',
                border: '1px solid color-mix(in srgb, #E11D48 30%, var(--ed-surface))',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold" style={{ color: 'var(--ed-ink)' }}>
                  💸 A devolver
                </p>
                <p className="text-sm font-bold tabular-nums shrink-0" style={{ color: '#E11D48' }}>
                  {formatMoney(Number(cc?.to_refund_total ?? 0))}
                </p>
              </div>
              <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--ed-ink-soft)' }}>
                Dinero que cobraste y hay que devolverle al cliente. Cuando lo hagas, tocá{' '}
                <strong style={{ color: 'var(--ed-ink)' }}>"Ya reintegré"</strong> para sacarlo de esta lista
                (queda registrado en el historial).
              </p>
              <ul className="mt-3 space-y-1.5">
                {refunds.map((r) => (
                  <li
                    key={`${r.appointment_id}:${r.kind}`}
                    className="rounded-xl px-3 py-2.5"
                    style={{
                      background: 'var(--ed-surface)',
                      border: '1px solid var(--ed-hairline)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onGoToAppointment(r.appointment_id)}
                        className="min-w-0 text-left transition-opacity hover:opacity-80"
                      >
                        <span
                          className="text-sm font-semibold truncate block"
                          style={{ color: 'var(--ed-ink)' }}
                        >
                          {formatTimeInTimezone(r.start_at, timezone)} hs · {r.customer_name}
                        </span>
                        <span className="text-xs block mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                          {r.reason}
                        </span>
                      </button>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="text-sm font-bold tabular-nums"
                          style={{ color: '#E11D48' }}
                        >
                          {formatMoney(Number(r.pending))}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRefunded(r)}
                          disabled={refundBusyId != null}
                          className="rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-opacity"
                          style={{
                            background: 'color-mix(in srgb, #16a34a 14%, var(--ed-surface))',
                            color: '#15803d',
                            border: '1px solid color-mix(in srgb, #16a34a 35%, var(--ed-surface))',
                            opacity: refundBusyId != null && refundBusyId !== r.appointment_id ? 0.5 : 1,
                          }}
                        >
                          {refundBusyId === r.appointment_id ? '…' : 'Ya reintegré'}
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              {refundError && (
                <p className="text-xs mt-2 font-semibold" style={{ color: '#E11D48' }}>
                  {refundError}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Mini tarjeta de un período (Hoy / Semana / Mes) para el resumen. */
function PeriodCard({
  label,
  sub,
  totals,
  taxes,
  highlight,
}: {
  label: string;
  sub: string;
  totals: PeriodTotals;
  taxes: BusinessTax[];
  highlight?: boolean;
}) {
  const taxLines = buildTaxLines(totals.billed, taxes);
  const taxTotal = taxLines.reduce((s, t) => s + t.amount, 0);
  return (
    <div
      className="rounded-2xl p-4 sm:p-5 min-w-0"
      style={{
        background: highlight
          ? 'color-mix(in srgb, var(--color-accent-fill) 8%, var(--ed-surface))'
          : 'var(--ed-surface)',
        border: `1px solid ${highlight
          ? 'color-mix(in srgb, var(--color-accent-fill) 30%, var(--ed-hairline))'
          : 'var(--ed-hairline)'}`,
      }}
    >
      <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
        {label}
      </p>
      <p className="text-xs mt-0.5 mb-3" style={{ color: 'var(--ed-muted)' }}>
        {sub}
      </p>
      <div className="space-y-2">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
            Facturación total
          </p>
          <p className="text-lg font-bold tabular-nums" style={{ color: 'var(--ed-ink)' }}>
            {formatMoney(totals.billed)}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
            Sin no verificados
          </p>
          <p className="text-lg font-bold tabular-nums" style={{ color: totals.unverified > 0 ? '#b45309' : 'var(--ed-ink)' }}>
            {formatMoney(totals.sinNoVerificados)}
          </p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 mt-3 pt-2.5" style={{ borderTop: '1px solid var(--ed-hairline)' }}>
        <span className="text-xs" style={{ color: 'var(--ed-muted)' }}>
          {totals.turnos} {totals.turnos === 1 ? 'turno' : 'turnos'}
          {totals.unverified > 0 && ` · ${formatMoney(totals.unverified)} sin registro de pago`}
        </span>
      </div>
      {taxLines.length > 0 && (
        <div className="mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--ed-hairline)' }}>
          <p className="text-[10px] font-bold uppercase tracking-widest mb-1.5" style={{ color: 'var(--ed-muted)' }}>
            Impuestos estimados
          </p>
          {taxLines.map((t) => (
            <div key={t.name} className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate" style={{ color: 'var(--ed-ink-soft)' }}>
                {t.name} · {formatAr(t.pct, 2)}%
              </span>
              <span className="font-semibold tabular-nums shrink-0" style={{ color: 'var(--ed-ink)' }}>
                {formatMoney(t.amount)}
              </span>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2 text-xs font-bold mt-1">
            <span style={{ color: 'var(--ed-ink-soft)' }}>Total</span>
            <span className="tabular-nums" style={{ color: 'var(--ed-ink)' }}>{formatMoney(taxTotal)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Tarjeta "Ganancia total": la facturación con y sin impuestos restados. */
function ProfitCard({
  billed,
  taxTotal,
  periodLabel,
}: {
  billed: number;
  taxTotal: number;
  periodLabel: string;
}) {
  const withTax = billed - taxTotal;
  return (
    <div
      className="rounded-2xl p-4 sm:p-5 min-w-0"
      style={{
        background: 'var(--ed-surface)',
        border: '1px solid var(--ed-hairline)',
      }}
    >
      <p className="text-[10px] font-bold uppercase tracking-widest mb-3" style={{ color: 'var(--ed-muted)' }}>
        {periodLabel}
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-xl p-3.5" style={{ background: 'var(--ed-surface-hover)' }}>
          <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
            Sin impuesto
          </p>
          <p className="text-lg font-bold tabular-nums mt-1" style={{ color: 'var(--ed-ink)' }}>
            {formatMoney(billed)}
          </p>
          <p className="text-xs mt-1" style={{ color: 'var(--ed-muted)' }}>
            la facturación tal cual
          </p>
        </div>
        <div className="rounded-xl p-3.5" style={{ background: 'var(--ed-surface-hover)' }}>
          <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
            Con impuesto
          </p>
          <p className="text-lg font-bold tabular-nums mt-1" style={{ color: 'var(--ed-ink)' }}>
            {formatMoney(withTax)}
          </p>
          <p className="text-xs mt-1" style={{ color: 'var(--ed-muted)' }}>
            facturación − {formatMoney(taxTotal)} de impuestos
          </p>
        </div>
      </div>
      {taxTotal <= 0 && (
        <p className="text-xs mt-2.5" style={{ color: 'var(--ed-muted)' }}>
          Cargá tus porcentajes en <strong style={{ color: 'var(--ed-ink-soft)' }}>Configuración → Mis impuestos</strong>{' '}
          y acá vas a ver la ganancia ya restada de impuestos, automática.
        </p>
      )}
    </div>
  );
}

/** Botón de descarga del resumen (PDF / CSV / MD). */
function DownloadButton({
  label,
  icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-80 disabled:opacity-40"
      style={{
        background: 'var(--ed-surface)',
        border: '1px solid var(--ed-hairline)',
        color: 'var(--ed-ink-soft)',
      }}
    >
      {icon}
      {label}
    </button>
  );
}

const ICON_DL = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="M7 10l5 5 5-5M12 15V3" />
  </svg>
);

export function DashboardEconomy() {
  const { businessId, role, businessSlug } = useAuth();
  const access = useAccess();
  const canAccess = access.canSee('economy');
  const navigate = useNavigate();
  const { business, timezone: bizTimezone } = useBusiness(businessSlug);
  const businessName = business?.name ?? 'mi negocio';

  const [revenue, setRevenue] = React.useState<BusinessRevenue | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [helpKey, setHelpKey] = React.useState<string | null>(null);

  // Resumen de facturación día a día (mes actual) + impuestos cargados.
  const [report, setReport] = React.useState<RevenueReport | null>(null);
  const [taxes, setTaxes] = React.useState<BusinessTax[]>([]);
  const [reportLoading, setReportLoading] = React.useState(true);
  const [reportError, setReportError] = React.useState<string | null>(null);
  // Período elegido para el detalle día a día + descargas.
  const [period, setPeriod] = React.useState<PeriodKey>('month');
  // Sección visible de Economía: Contabilidad / Estadísticas / Cierre de caja.
  const [ecoTab, setEcoTab] = React.useState<'contabilidad' | 'estadisticas' | 'cierre'>('contabilidad');

  // Cierre de caja: día seleccionado (hoy por defecto en la timezone local).
  const [cashDay, setCashDay] = React.useState(() => getTodayInTimezone());
  const [cashClose, setCashClose] = React.useState<BusinessCashClose | null>(null);
  const [cashLoading, setCashLoading] = React.useState(true);
  const [cashError, setCashError] = React.useState<string | null>(null);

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

  // Reporte del mes actual (cubre día, semana y mes) + impuestos.
  React.useEffect(() => {
    if (!canAccess || !businessId) return;
    let cancelled = false;
    (async () => {
      setReportLoading(true);
      const today = isoDate(new Date());
      const from = today.slice(0, 8) + '01';
      const [{ report: rep }, { taxes: taxData }] = await Promise.all([
        getRevenueReport(businessId, from, today),
        getBusinessTaxes(businessId),
      ]);
      if (cancelled) return;
      setReport(rep);
      setTaxes(taxData);
      setReportError(rep ? null : 'No se pudo cargar el resumen. Intentá de nuevo.');
      setReportLoading(false);
    })();
    return () => { cancelled = true; };
  }, [canAccess, businessId]);

  // El cierre lee las tablas de pagos en vivo: se recarga al cambiar el día
  // (cashReloadKey se bumpa tras registrar una devolución).
  const [cashReloadKey, setCashReloadKey] = React.useState(0);
  React.useEffect(() => {
    if (!canAccess || !businessId) return;
    let cancelled = false;
    (async () => {
      setCashLoading(true);
      const { cashClose: data, error: err } = await getBusinessCashClose(businessId, cashDay);
      if (cancelled) return;
      setCashClose(data);
      setCashError(err ?? null);
      setCashLoading(false);
    })();
    return () => { cancelled = true; };
  }, [canAccess, businessId, cashDay, cashReloadKey]);

  const months = revenue?.by_month ?? [];
  const maxRevenue = Math.max(...months.map((m) => Number(m.revenue)), 1);
  const hasData = (revenue?.appointments_count ?? 0) > 0;

  const bestMonth = months.length
    ? months.reduce((best, m) => (Number(m.revenue) > Number(best.revenue) ? m : best), months[0])
    : null;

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

  // ---- Resumen diario / semanal / mensual (RPC del mes actual) ------------
  const days = React.useMemo(() => report?.days ?? [], [report]);
  const dayTotals = React.useMemo(() => periodTotals(days, 'day'), [days]);
  const weekTotals = React.useMemo(() => periodTotals(days, 'week'), [days]);
  const monthTotals = React.useMemo(() => periodTotals(days, 'month'), [days]);

  // Período elegido para el detalle día a día + las descargas.
  const periodRangeNow = React.useMemo(() => periodRange(period, new Date()), [period]);
  const periodDays = React.useMemo(
    () => days.filter((d) => d.day >= periodRangeNow.from && d.day <= periodRangeNow.to),
    [days, periodRangeNow],
  );
  const periodTotalsNow = React.useMemo(() => periodTotals(days, period), [days, period]);
  const exportPayload = React.useMemo(
    () => ({
      businessName,
      from: periodRangeNow.from,
      to: periodRangeNow.to,
      days: periodDays,
      taxes,
    }),
    [businessName, periodRangeNow, periodDays, taxes],
  );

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

  return (
    <DashboardLayout currentTab="economy">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-6">
          <p className="ed-kicker">Economía</p>
          <h1 className="ed-display mt-1" style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', color: 'var(--ed-ink)' }}>
            Tu plata, en orden
          </h1>
          <p className="text-sm mt-1" style={{ color: 'var(--ed-muted)' }}>
            Facturación del día, la semana y el mes — con impuestos estimados y tus datos para descargar.
          </p>
        </div>

        {/* Switch de secciones: Contabilidad / Estadísticas / Cierre de caja */}
        <div
          className="flex items-center gap-1 rounded-2xl p-1 mb-6 w-full sm:w-fit"
          style={{ background: 'var(--ed-surface-hover)', border: '1px solid var(--ed-hairline)' }}
          role="tablist"
          aria-label="Sección de Economía"
        >
          {(
            [
              ['contabilidad', 'Contabilidad'],
              ['estadisticas', 'Estadísticas'],
              ['cierre', 'Cierre de caja'],
            ] as Array<['contabilidad' | 'estadisticas' | 'cierre', string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={ecoTab === key}
              onClick={() => setEcoTab(key)}
              className="flex-1 sm:flex-none rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-all"
              style={{
                background: ecoTab === key ? 'var(--ed-surface)' : 'transparent',
                color: ecoTab === key ? 'var(--color-accent-fill)' : 'var(--ed-muted)',
                border: ecoTab === key ? '1px solid var(--ed-hairline)' : '1px solid transparent',
                boxShadow: ecoTab === key ? 'var(--ed-shadow-sm, 0 1px 2px rgba(0,0,0,0.06))' : 'none',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* ============ SECCIÓN: CONTABILIDAD ============ */}
        {ecoTab === 'contabilidad' && (
        <div className="mb-8">
          <div className="flex items-center gap-2 mb-3">
            <p className="ed-section-label">Contabilidad</p>
            <HelpButton label="Resumen del período" onClick={() => setHelpKey('resumenPeriodo')} />
          </div>

          {reportLoading ? (
            <div className="flex justify-center py-12">
              <LoadingSpinner size="md" />
            </div>
          ) : reportError ? (
            <div className="ed-card p-6 text-center text-sm" style={{ color: 'var(--ed-muted)' }}>
              {reportError}
            </div>
          ) : (
            <>
              {/* Tarjetas Hoy / Semana / Mes */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <PeriodCard label="Hoy" sub={PERIOD_META.day.sub} totals={dayTotals} taxes={taxes} />
                <PeriodCard label="Semana" sub={PERIOD_META.week.sub} totals={weekTotals} taxes={taxes} />
                <PeriodCard label="Mes" sub={PERIOD_META.month.sub} totals={monthTotals} taxes={taxes} highlight />
              </div>

              {taxes.length === 0 && (
                <p className="text-xs mt-2.5" style={{ color: 'var(--ed-muted)' }}>
                  ¿Querés ver cuánto pagás de impuesto por período? Cargá tus porcentajes en{' '}
                  <strong style={{ color: 'var(--ed-ink-soft)' }}>Configuración → Mis impuestos</strong>.
                </p>
              )}

              {/* Ganancia total (con / sin impuesto) por período */}
              <div className="mt-4">
                <div className="flex items-center gap-2 mb-2.5">
                  <p className="ed-section-label" style={{ margin: 0 }}>Ganancia total</p>
                  <HelpButton label="Ganancia total" onClick={() => setHelpKey('ganancia')} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <ProfitCard
                    billed={dayTotals.billed}
                    taxTotal={buildTaxLines(dayTotals.billed, taxes).reduce((s, t) => s + t.amount, 0)}
                    periodLabel="Hoy"
                  />
                  <ProfitCard
                    billed={weekTotals.billed}
                    taxTotal={buildTaxLines(weekTotals.billed, taxes).reduce((s, t) => s + t.amount, 0)}
                    periodLabel="Semana"
                  />
                  <ProfitCard
                    billed={monthTotals.billed}
                    taxTotal={buildTaxLines(monthTotals.billed, taxes).reduce((s, t) => s + t.amount, 0)}
                    periodLabel="Mes"
                  />
                </div>
              </div>

              {/* Detalle del período + descargas */}
              <div
                className="rounded-3xl border p-5 sm:p-6 mt-4"
                style={{ borderColor: 'var(--ed-hairline)', background: 'var(--ed-surface)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold" style={{ color: 'var(--ed-ink)' }}>
                      Detalle del período
                    </h2>
                    <div
                      className="flex items-center gap-0.5 rounded-xl p-0.5"
                      style={{ background: 'var(--ed-surface-hover)', border: '1px solid var(--ed-hairline)' }}
                      role="radiogroup"
                      aria-label="Período del detalle"
                    >
                      {(['day', 'week', 'month'] as PeriodKey[]).map((k) => (
                        <button
                          key={k}
                          type="button"
                          role="radio"
                          aria-checked={period === k}
                          onClick={() => setPeriod(k)}
                          className="rounded-lg px-3 py-1 text-xs font-semibold transition-opacity"
                          style={{
                            background: period === k ? 'var(--ed-surface)' : 'transparent',
                            color: period === k ? 'var(--color-accent-fill)' : 'var(--ed-muted)',
                            border: period === k ? '1px solid var(--ed-hairline)' : '1px solid transparent',
                          }}
                        >
                          {PERIOD_META[k].label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Descargas */}
                  <div className="flex items-center gap-2">
                    <DownloadButton
                      label="PDF"
                      icon={ICON_DL}
                      disabled={periodDays.length === 0}
                      onClick={() => exportPdf(exportPayload)}
                    />
                    <DownloadButton
                      label="Excel / Sheets"
                      icon={ICON_DL}
                      disabled={periodDays.length === 0}
                      onClick={() => exportCsv(exportPayload)}
                    />
                    <DownloadButton
                      label=".md"
                      icon={ICON_DL}
                      disabled={periodDays.length === 0}
                      onClick={() => exportMarkdown(exportPayload)}
                    />
                  </div>
                </div>

                {/* Las dos cifras del período, lado a lado */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-1">
                  <div className="rounded-2xl p-4" style={{ background: 'var(--ed-surface-hover)' }}>
                    <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                      Facturación total
                    </p>
                    <p className="text-xl font-bold tabular-nums mt-1" style={{ color: 'var(--ed-ink)' }}>
                      {formatMoney(periodTotalsNow.billed)}
                    </p>
                  </div>
                  <div className="rounded-2xl p-4" style={{ background: 'var(--ed-surface-hover)' }}>
                    <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                      Sin contar los no verificados
                    </p>
                    <p className="text-xl font-bold tabular-nums mt-1" style={{ color: 'var(--ed-ink)' }}>
                      {formatMoney(periodTotalsNow.sinNoVerificados)}
                    </p>
                  </div>
                </div>

                {/* Impuestos estimados del período */}
                {taxes.length > 0 && buildTaxLines(periodTotalsNow.billed, taxes).length > 0 && (
                  <div className="mt-3">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--ed-muted)' }}>
                        Impuestos estimados sobre {formatMoney(periodTotalsNow.billed)}
                      </p>
                      <HelpButton label="Impuestos estimados" onClick={() => setHelpKey('impuestos')} />
                    </div>
                    {buildTaxLines(periodTotalsNow.billed, taxes).map((t) => (
                      <div
                        key={t.name}
                        className="flex items-center justify-between gap-3 py-2"
                        style={{ borderTop: '1px solid var(--ed-hairline)' }}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate" style={{ color: 'var(--ed-ink-soft)' }}>
                            {t.name}
                          </p>
                          <p className="text-xs" style={{ color: 'var(--ed-muted)' }}>
                            {formatAr(t.pct, 2)}% ·{' '}
                            {t.calc_kind === 'iva_incluido' ? 'incluido en el precio' : 'sobre el total'}
                          </p>
                        </div>
                        <p className="text-sm font-semibold tabular-nums shrink-0" style={{ color: 'var(--ed-ink)' }}>
                          {formatMoney(t.amount)}
                        </p>
                      </div>
                    ))}
                    <div
                      className="flex items-center justify-between gap-3 py-2"
                      style={{ borderTop: '1px solid var(--ed-hairline)' }}
                    >
                      <p className="text-sm font-bold" style={{ color: 'var(--ed-ink)' }}>
                        Total impuestos
                      </p>
                      <p className="text-sm font-bold tabular-nums" style={{ color: 'var(--ed-ink)' }}>
                        {formatMoney(buildTaxLines(periodTotalsNow.billed, taxes).reduce((s, t) => s + t.amount, 0))}
                      </p>
                    </div>
                  </div>
                )}

                {/* Día a día del período */}
                {periodDays.length === 0 ? (
                  <p className="text-sm py-6 text-center" style={{ color: 'var(--ed-muted)' }}>
                    No hay turnos en este período.
                  </p>
                ) : (
                  <div className="mt-3">
                    {periodDays.map((d, idx) => {
                      const billed = Number(d.billed);
                      const unverified = Number(d.unverified_total);
                      const dayDate = new Date(`${d.day}T12:00:00`);
                      return (
                        <div
                          key={d.day}
                          className="flex items-center justify-between gap-3 py-2.5"
                          style={{ borderTop: idx > 0 ? '1px solid var(--ed-hairline)' : 'none' }}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium capitalize truncate" style={{ color: 'var(--ed-ink-soft)' }}>
                              {dayDate.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' })}
                            </p>
                            <p className="text-xs" style={{ color: 'var(--ed-muted)' }}>
                              {d.appointments_count} {Number(d.appointments_count) === 1 ? 'turno' : 'turnos'}
                              {unverified > 0 && ` · ${formatMoney(unverified)} sin registro de pago`}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-semibold tabular-nums" style={{ color: 'var(--ed-ink)' }}>
                              {formatMoney(billed)}
                            </p>
                            {unverified > 0 && (
                              <p className="text-xs tabular-nums" style={{ color: '#b45309' }}>
                                sin no verificados: {formatMoney(billed - unverified)}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

            </>
          )}
        </div>
        )}

        {/* ============ SECCIÓN: CIERRE DE CAJA ============ */}
        {ecoTab === 'cierre' && (
          <div className="mb-8">
            <CashCloseSection
              day={cashDay}
              onDayChange={setCashDay}
              timezone={bizTimezone}
              cashClose={cashClose}
              loading={cashLoading}
              error={cashError}
              onHelp={() => setHelpKey('cierreCaja')}
              onGoToAppointment={(id) => navigate(`/dashboard/agenda?appointment=${id}`)}
              onRefunded={() => setCashReloadKey((k) => k + 1)}
            />
          </div>
        )}

        {/* ============ SECCIÓN: ESTADÍSTICAS ============ */}
        {ecoTab === 'estadisticas' && (
        <div>
          <p className="ed-section-label mb-3">Estadísticas</p>

          {loading ? (
            <div className="flex justify-center py-16">
              <LoadingSpinner size="lg" />
            </div>
          ) : error ? (
            <div className="text-center py-16 text-sm" style={{ color: 'var(--ed-muted)' }}>
              {error}
            </div>
          ) : !revenue ? null : (
            <div className="space-y-4">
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