export interface ChileHoliday {
  date: string;
  name: string;
  mandatoryClosure: boolean; // Irrenunciable (Ley 19.973)
}

function formatUtcDate(date: Date): string {
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(
    date.getUTCMonth() + 1
  ).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Computes Easter Sunday for any Gregorian year (Meeus/Jones/Butcher algorithm).
 */
function computeEasterSundayUtc(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days)
  );
}

/**
 * Returns Chile's core national holidays offline for a given calendar year.
 * Movable dates are derived from Easter; fixed dates include irrenunciables.
 */
export function getChileHolidaysForYear(year: number): Map<string, ChileHoliday> {
  const map = new Map<string, ChileHoliday>();
  const add = (mmdd: string, name: string, mandatoryClosure = false) => {
    const date = `${year}-${mmdd}`;
    map.set(date, { date, name, mandatoryClosure });
  };

  add('01-01', 'Año Nuevo', true);

  const easter = computeEasterSundayUtc(year);
  const goodFriday = formatUtcDate(addUtcDays(easter, -2));
  const holySaturday = formatUtcDate(addUtcDays(easter, -1));
  map.set(goodFriday, {
    date: goodFriday,
    name: 'Viernes Santo',
    mandatoryClosure: false,
  });
  map.set(holySaturday, {
    date: holySaturday,
    name: 'Sábado Santo',
    mandatoryClosure: false,
  });

  add('05-01', 'Día del Trabajo', true);
  add('05-21', 'Glorias Navales', false);
  add('06-29', 'San Pedro y San Pablo', false);
  add('07-16', 'Virgen del Carmen', false);
  add('08-15', 'Asunción de la Virgen', false);
  add('09-18', 'Fiestas Patrias', true);
  add('09-19', 'Glorias del Ejército', true);
  add('10-12', 'Encuentro de Dos Mundos', false);
  add('10-31', 'Iglesias Evangélicas', false);
  add('11-01', 'Todos los Santos', false);
  add('12-08', 'Inmaculada Concepción', false);
  add('12-25', 'Navidad', true);

  return map;
}

export function getChileHolidaysForMonth(
  yearMonth: string
): Map<string, ChileHoliday> {
  const [yearStr] = yearMonth.split('-');
  const year = Number(yearStr);
  if (!Number.isInteger(year) || year < 1900 || year > 2200) {
    return new Map();
  }
  const all = getChileHolidaysForYear(year);
  const filtered = new Map<string, ChileHoliday>();
  const prefix = `${yearMonth}-`;
  for (const [date, holiday] of all.entries()) {
    if (date.startsWith(prefix)) {
      filtered.set(date, holiday);
    }
  }
  return filtered;
}
