import {
  dateAtNoon,
  dateFromCalendarSelection,
  isValidLocalDate,
  isValidTime,
  localDate,
  shiftLocalDateDays,
  shiftLocalDateMonths,
  toUtcIso,
} from "./dates";

it("validates real calendar days and leap years", () => {
  expect(isValidLocalDate("2024-02-29")).toBe(true);
  expect(isValidLocalDate("2026-02-29")).toBe(false);
  expect(isValidLocalDate("2026-04-31")).toBe(false);
  expect(isValidLocalDate("2026-13-01")).toBe(false);
  expect(isValidLocalDate("2026-00-01")).toBe(false);
  expect(isValidLocalDate("2026-9-1")).toBe(false);
  expect(isValidLocalDate("2000-02-29")).toBe(true);
  expect(isValidLocalDate("1900-02-29")).toBe(false);
});
it("round-trips selected local dates without UTC date shifting", () => {
  for (const day of ["2024-02-29", "2026-04-05", "2026-10-04", "2026-12-31"]) {
    expect(localDate(dateAtNoon(day))).toBe(day);
    // Material date results represent UTC calendar fields even on a negative-offset device.
    expect(dateFromCalendarSelection(new Date(day + "T00:00:00Z"))).toBe(day);
    expect(localDate(new Date(toUtcIso(day, "12:30")))).toBe(day);
  }
});
it("clamps months and crosses local day boundaries correctly", () => {
  expect(shiftLocalDateMonths("2026-03-31", -1)).toBe("2026-02-28");
  expect(shiftLocalDateDays("2026-10-04", -6)).toBe("2026-09-28");
  expect(shiftLocalDateDays("2026-01-01", -1)).toBe("2025-12-31");
});
it("rejects malformed times and dates before producing saved timestamps", () => {
  expect(isValidTime("23:59")).toBe(true);
  expect(isValidTime("24:00")).toBe(false);
  expect(isValidTime("12:60")).toBe(false);
  expect(() => toUtcIso("2026-02-30", "12:00")).toThrow();
});
