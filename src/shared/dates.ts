function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function localTime(date = new Date()): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function toUtcIso(date: string, time: string): string {
  if (!isValidLocalDate(date) || !isValidTime(time))
    throw new Error("Choose a valid date and time.");
  const result = new Date(`${date}T${time}:00`);
  if (localDate(result) !== date || localTime(result) !== time)
    throw new Error(
      "This time does not exist on that date due to a clock change. Choose another time.",
    );
  return result.toISOString();
}

export function isValidLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return (
    day <=
    [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  );
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function dateAtNoon(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(12, 0, 0, 0);
  return date;
}

/** Material DatePicker returns UTC midnight as a date-only value, not a local instant. */
export function dateFromCalendarSelection(date: Date): string {
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function displayDate(value: string, locale?: string): string {
  if (!isValidLocalDate(value)) return value;
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(dateAtNoon(value));
}

export function shiftLocalDateDays(value: string, delta: number): string {
  const date = dateAtNoon(value);
  date.setDate(date.getDate() + delta);
  return localDate(date);
}

export function currentMonth(): string {
  return localDate().slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const next = new Date(year, monthNumber - 1 + delta, 1);
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}`;
}

export function monthLabel(month: string, locale: string): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  }).format(new Date(year, monthNumber - 1, 1));
}

export function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber, 0).getDate();
}

export function monthDate(month: string, day: number): string {
  return `${month}-${pad(Math.min(Math.max(day, 1), daysInMonth(month)))}`;
}

export function shiftLocalDateMonths(date: string, delta: number): string {
  const [year, monthNumber, day] = date.split("-").map(Number);
  const target = new Date(year, monthNumber - 1 + delta, 1);
  const month = `${target.getFullYear()}-${pad(target.getMonth() + 1)}`;
  return monthDate(month, day);
}

export function daysBetween(from: string, to: string): number {
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T00:00:00Z`).getTime();
  return Math.floor((end - start) / 86_400_000);
}
