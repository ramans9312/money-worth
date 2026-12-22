import {
  minorToInput,
  parseMoneyToMinor,
  parseNonNegativeMoneyToMinor,
} from "./money";

describe("money helpers", () => {
  it("parses valid currency input into integer minor units", () => {
    expect(parseMoneyToMinor("12.34")).toBe(1234);
    expect(parseMoneyToMinor("1,200")).toBe(120000);
    expect(parseMoneyToMinor("5")).toBe(500);
  });

  it("rejects invalid, zero, negative, and over-precision transaction amounts", () => {
    expect(parseMoneyToMinor("0")).toBeNull();
    expect(parseMoneyToMinor("-1")).toBeNull();
    expect(parseMoneyToMinor("1.234")).toBeNull();
    expect(parseMoneyToMinor("not money")).toBeNull();
  });

  it("allows a zero net-worth value and formats minor units for editing", () => {
    expect(parseNonNegativeMoneyToMinor("0")).toBe(0);
    expect(parseNonNegativeMoneyToMinor("100.05")).toBe(10005);
    expect(minorToInput(10005)).toBe("100.05");
  });
});
