import {
  axisMoneyLabels,
  carriedPointIndex,
  chartDomain,
  dateFraction,
  formatPercentChange,
} from "./chart-math";

describe("net-worth chart scale", () => {
  it("makes a $3,000 movement on a $1m balance occupy at least half the plot", () => {
    const domain = chartDomain([100_000_000, 100_300_000]);
    expect(300_000 / (domain.max - domain.min)).toBeGreaterThanOrEqual(0.5);
    expect(domain.min).toBeGreaterThan(0);
    expect(domain.min).toBeLessThan(100_000_000);
    expect(domain.max).toBeGreaterThan(100_300_000);
  });
  it.each([
    [0, 0],
    [100_000_000, 100_000_000],
    [-5000, -5000],
    [1, 2],
    [-100, 100],
  ])("has a finite, nonzero domain for %j", (...values) => {
    const domain = chartDomain(values);
    expect(domain.max).toBeGreaterThan(domain.min);
    expect(domain.min).toBeLessThanOrEqual(Math.min(...values));
    expect(domain.max).toBeGreaterThanOrEqual(Math.max(...values));
    expect(domain.ticks.every(Number.isFinite)).toBe(true);
  });
  it("includes zero only when requested or inside the actual range", () => {
    expect(chartDomain([1000, 1100], "zero").min).toBeLessThanOrEqual(0);
    expect(chartDomain([-1100, -1000], "auto").max).toBeLessThan(0);
    const mixed = chartDomain([-1100, 1000]);
    expect(mixed.ticks).toContain(0);
  });
  it("does not discard visible outliers", () => {
    expect(
      chartDomain([100_000, 100_010, 100_000_000]).max,
    ).toBeGreaterThanOrEqual(100_000_000);
  });
  it("keeps adjacent million-dollar labels distinct and small percentages visible", () => {
    const ticks = [99_950_000, 100_000_000, 100_050_000, 100_100_000];
    expect(new Set(axisMoneyLabels(ticks, "AUD", "en-AU")).size).toBe(
      ticks.length,
    );
    expect(formatPercentChange(0.003, "en-AU")).toBe("+0.30%");
    expect(formatPercentChange(null, "en-AU")).toBe("N/A");
  });
});

it("spaces irregular dates by elapsed days and carries values through gaps", () => {
  expect(dateFraction("2026-09-02", "2026-09-01", "2026-09-11")).toBeCloseTo(
    0.1,
  );
  expect(dateFraction("2026-09-10", "2026-09-01", "2026-09-11")).toBeCloseTo(
    0.9,
  );
  expect(dateFraction("2026-09-01", "2026-09-01", "2026-09-01")).toBe(0.5);
  expect(
    carriedPointIndex(["2026-09-01", "2026-09-10", "2026-09-14"], "2026-09-09"),
  ).toBe(0);
  expect(
    carriedPointIndex(["2026-09-01", "2026-09-10", "2026-09-14"], "2026-09-10"),
  ).toBe(1);
});
