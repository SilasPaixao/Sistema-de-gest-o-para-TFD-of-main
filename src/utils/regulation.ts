import { Schedule } from '../types.js';

/** Data de hoje (YYYY-MM-DD) no fuso informado, ou no fuso local se omitido. */
export function todayISO(timeZone?: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Veículo bloqueado por uma Saída de Hospital (Regulação). O bloqueio vale só para a data da viagem. */
export function isVehicleBlocked(schedules: Schedule[], vehicleId: string, date: string, excludeId?: string | null): boolean {
  return schedules.some(s =>
    s.id !== excludeId && s.tripType === 'regulacao' && !!s.vehicleUnavailable &&
    s.vehicleId === vehicleId && s.startDate === date
  );
}
