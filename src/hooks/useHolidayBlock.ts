import * as React from 'react';
import { supabase } from '@/lib/supabase';
import { getUpcomingHolidays } from '@/services/holidayService';

/**
 * Preferencia "bloquear feriados" del negocio + feriados AR del año en curso
 * (cacheados en localStorage por holidayService).
 *
 * El bloqueo es solo de front: los feriados viven en una API externa (nager.at),
 * no en la base de datos, así que la validación dura no existe en este MVP.
 */
export function useHolidayBlock(businessSlug: string | null | undefined) {
  const [blockHolidays, setBlockHolidays] = React.useState<boolean>(false);
  const [holidayDates, setHolidayDates] = React.useState<Set<string>>(new Set());
  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [bizRes, holidays] = await Promise.all([
          businessSlug
            ? supabase.from('businesses').select('block_holidays').eq('slug', businessSlug).maybeSingle()
            : Promise.resolve({ data: null } as { data: unknown }),
          getUpcomingHolidays(),
        ]);
        if (cancelled) return;
        const row = bizRes.data as { block_holidays?: boolean } | null;
        setBlockHolidays(Boolean(row?.block_holidays));
        setHolidayDates(new Set((holidays || []).map((h) => h.date)));
      } catch (e) {
        console.error('[Neudi] Error cargando feriados:', e);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [businessSlug]);

  const isHoliday = React.useCallback(
    (dateStr: string) => holidayDates.has(dateStr),
    [holidayDates],
  );

  return { blockHolidays, isHoliday, loaded };
}