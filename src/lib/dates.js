export const MADRID_TIME_ZONE = 'Europe/Madrid';

const madridPartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: MADRID_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const displayDateTimeFormatter = new Intl.DateTimeFormat('es-ES', {
  timeZone: MADRID_TIME_ZONE,
  dateStyle: 'short',
  timeStyle: 'short',
});

const displayMonthFormatter = new Intl.DateTimeFormat('es-ES', {
  timeZone: MADRID_TIME_ZONE,
  month: 'long',
  year: 'numeric',
});

const euroFormatter = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function getMadridParts(date) {
  const parts = madridPartsFormatter.formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  return map;
}

/**
 * Convierte una fecha/hora de pared en Europe/Madrid a instante UTC exacto,
 * contemplando transiciones de horario de verano (CET/CEST).
 */
export function madridWallTimeToUtc(year, month, day, hour = 0, minute = 0, second = 0) {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let utcMs = targetAsUtc;

  for (let i = 0; i < 2; i += 1) {
    const obs = getMadridParts(new Date(utcMs));
    const observedAsUtc = Date.UTC(
      obs.year,
      obs.month - 1,
      obs.day,
      obs.hour,
      obs.minute,
      obs.second
    );
    const diff = observedAsUtc - targetAsUtc;
    utcMs -= diff;
  }

  return new Date(utcMs);
}

/**
 * Devuelve el mes actual en Europe/Madrid con formato YYYY-MM.
 */
export function getCurrentMadridYearMonth(now = new Date()) {
  const parts = getMadridParts(now);
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}`;
}

/**
 * Calcula los límites UTC exactos [startUtc, endUtc) para un mes YYYY-MM en Europe/Madrid.
 */
export function getMadridMonthUtcRange(yearMonth) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  if (!match) {
    throw new Error('Formato de mes inválido. Se esperaba YYYY-MM.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) {
    throw new Error('Mes fuera de rango (01-12).');
  }

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;

  const startDate = madridWallTimeToUtc(year, month, 1, 0, 0, 0);
  const endDate = madridWallTimeToUtc(nextYear, nextMonth, 1, 0, 0, 0);

  return {
    yearMonth: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`,
    startUtc: startDate.toISOString(),
    endUtc: endDate.toISOString(),
    label: displayMonthFormatter.format(new Date(startDate.getTime() + 12 * 3600 * 1000)),
  };
}

/**
 * Calcula el inicio del día (00:00:00) hace `days` días en Europe/Madrid como ISO UTC.
 */
export function getMadridDaysAgoUtcIso(days = 7, now = new Date()) {
  const parts = getMadridParts(now);
  const shiftedCalendar = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - days));
  const start = madridWallTimeToUtc(
    shiftedCalendar.getUTCFullYear(),
    shiftedCalendar.getUTCMonth() + 1,
    shiftedCalendar.getUTCDate(),
    0,
    0,
    0
  );
  return start.toISOString();
}

export function formatMadridDateTime(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return displayDateTimeFormatter.format(date);
}

export function formatEuro(amount) {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
    return '—';
  }
  return euroFormatter.format(Number(amount));
}
