import { describe, it, expect, vi } from 'vitest';

// El cliente supabase lee cookies al importarse (document no existe en node):
// stubeamos el módulo; estos helpers puros no lo usan.
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import {
  formatISODate,
  periodWord,
  STATUS_COLORS,
  type StatusColor,
  type PeriodType,
} from '@/services/subscriptionClientsService';

// T.1 (plan-subscripciones.md): helpers puros de la pestaña Subscripciones.
// La aritmética de períodos (subscription_add_periods) y el color de estado
// viven en la DB (migración 051) y se verificaron ahí:
//   subscription_add_periods('2026-12-26', 2, 'month') = 2027-02-26
//   subscription_add_periods('2026-12-26', 3, 'week')  = 2027-01-16

describe('formatISODate', () => {
  it('formatea YYYY-MM-DD a dd/mm/yyyy', () => {
    expect(formatISODate('2026-12-26')).toBe('26/12/2026');
    expect(formatISODate('2027-01-16')).toBe('16/01/2027');
  });

  it('tolera fechas con hora (timestamp)', () => {
    expect(formatISODate('2026-12-26T15:30:00+00')).toBe('26/12/2026');
  });

  it('devuelve un guión para valores vacíos', () => {
    expect(formatISODate(null)).toBe('—');
    expect(formatISODate(undefined)).toBe('—');
    expect(formatISODate('')).toBe('—');
  });
});

describe('periodWord', () => {
  it('mensual', () => {
    expect(periodWord('month' as PeriodType)).toBe('mes');
    expect(periodWord('month' as PeriodType, true)).toBe('meses');
  });

  it('semanal', () => {
    expect(periodWord('week' as PeriodType)).toBe('semana');
    expect(periodWord('week' as PeriodType, true)).toBe('semanas');
  });
});

describe('STATUS_COLORS', () => {
  const colors: StatusColor[] = ['green', 'amber', 'red', 'grey'];

  it('tiene las 4 variantes con label', () => {
    for (const c of colors) {
      expect(STATUS_COLORS[c]).toBeDefined();
      expect(STATUS_COLORS[c].label.length).toBeGreaterThan(0);
    }
  });

  it('verde = al día, ámbar = último período, rojo = vencida', () => {
    expect(STATUS_COLORS.green.label).toBe('Al día');
    expect(STATUS_COLORS.amber.label).toBe('Último período');
    expect(STATUS_COLORS.red.label).toBe('Vencida');
  });
});