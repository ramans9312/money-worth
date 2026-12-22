export type ScaleMode = "auto" | "zero";

/** Input and tick values are integer minor units. */
export function chartDomain(values: number[], mode: ScaleMode = "auto") {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { min: -100, max: 100, ticks: [-100, 0, 100] };
  let low = finite[0],
    high = finite[0];
  for (const value of finite) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (mode === "zero") {
    low = Math.min(low, 0);
    high = Math.max(high, 0);
  }
  const spread = high - low;
  const padding =
    spread === 0
      ? Math.max(1000, Math.abs(low) * 0.001)
      : Math.max(1, spread * 0.1);
  const targetStep = (spread + padding * 2) / 4;
  const power = 10 ** Math.floor(Math.log10(targetStep));
  const step = Math.max(
    1,
    ([1, 2, 2.5, 5, 10].find((n) => n * power >= targetStep) ?? 10) * power,
  );
  const min = Math.floor((low - padding) / step) * step;
  const max = Math.ceil((high + padding) / step) * step;
  const count = Math.round((max - min) / step);
  const ticks = Array.from({ length: count + 1 }, (_, index) =>
    Math.round(min + index * step),
  );
  return { min, max, ticks };
}

/** UTC is used only as an ordinal for date-only chart coordinates (not saved dates). */
export function dateOrdinal(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 86_400_000;
}

export function dateFraction(date: string, from: string, to: string): number {
  const span = dateOrdinal(to) - dateOrdinal(from);
  return span === 0 ? 0.5 : (dateOrdinal(date) - dateOrdinal(from)) / span;
}

export function carriedPointIndex(dates: string[], day: string): number {
  let left = 0,
    right = dates.length - 1;
  while (left <= right) {
    const middle = Math.floor((left + right) / 2);
    if (dates[middle] <= day) left = middle + 1;
    else right = middle - 1;
  }
  return Math.max(0, right);
}

export function formatPercentChange(
  value: number | null,
  locale?: string,
): string {
  if (value === null) return "N/A";
  return new Intl.NumberFormat(locale, {
    style: "percent",
    signDisplay: "exceptZero",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function axisMoneyLabels(
  ticks: number[],
  currency: string,
  locale: string,
): string[] {
  for (const digits of [1, 2, 3]) {
    const formatter = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: digits,
    });
    const labels = ticks.map((value) => formatter.format(value / 100));
    if (new Set(labels).size === ticks.length) return labels;
  }
  return ticks.map((value) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value / 100),
  );
}
