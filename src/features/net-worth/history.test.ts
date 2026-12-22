import {
  buildPortfolioHistory,
  type HistoryItem,
  type HistoryStatus,
  type HistoryValue,
} from "./history";

const items: HistoryItem[] = [
  { id: "cash", kind: "asset", deletedAt: null },
  { id: "loan", kind: "liability", deletedAt: null },
];

const statuses: HistoryStatus[] = [
  {
    id: "s1",
    itemId: "cash",
    status: "active",
    effectiveAt: "2026-01-01T09:00:00Z",
    effectiveOn: "2026-01-01",
    createdAt: "2026-01-01T09:00:00Z",
    deletedAt: null,
  },
  {
    id: "s2",
    itemId: "loan",
    status: "active",
    effectiveAt: "2026-01-01T09:00:00Z",
    effectiveOn: "2026-01-01",
    createdAt: "2026-01-01T09:00:00Z",
    deletedAt: null,
  },
];

describe("portfolio history", () => {
  it("retains every value event while returning one end-of-day portfolio point", () => {
    const values: HistoryValue[] = [
      {
        id: "v1",
        itemId: "cash",
        valueMinor: 100_00,
        effectiveAt: "2026-01-01T09:00:00Z",
        effectiveOn: "2026-01-01",
        createdAt: "2026-01-01T09:00:00Z",
        deletedAt: null,
      },
      {
        id: "v2",
        itemId: "cash",
        valueMinor: 150_00,
        effectiveAt: "2026-01-01T18:00:00Z",
        effectiveOn: "2026-01-01",
        createdAt: "2026-01-01T18:00:00Z",
        deletedAt: null,
      },
      {
        id: "v3",
        itemId: "loan",
        valueMinor: 40_00,
        effectiveAt: "2026-01-01T10:00:00Z",
        effectiveOn: "2026-01-01",
        createdAt: "2026-01-01T10:00:00Z",
        deletedAt: null,
      },
    ];

    expect(buildPortfolioHistory(items, values, statuses)).toEqual([
      {
        date: "2026-01-01",
        assetsMinor: 150_00,
        liabilitiesMinor: 40_00,
        netWorthMinor: 110_00,
      },
    ]);
  });

  it("uses the last known values and excludes an item after an archive event", () => {
    const values: HistoryValue[] = [
      {
        id: "v1",
        itemId: "cash",
        valueMinor: 200_00,
        effectiveAt: "2026-01-01T09:00:00Z",
        effectiveOn: "2026-01-01",
        createdAt: "2026-01-01T09:00:00Z",
        deletedAt: null,
      },
      {
        id: "v2",
        itemId: "loan",
        valueMinor: 50_00,
        effectiveAt: "2026-01-01T09:00:00Z",
        effectiveOn: "2026-01-01",
        createdAt: "2026-01-01T09:00:00Z",
        deletedAt: null,
      },
    ];
    const lifecycle: HistoryStatus[] = [
      ...statuses,
      {
        id: "s3",
        itemId: "loan",
        status: "archived",
        effectiveAt: "2026-02-01T09:00:00Z",
        effectiveOn: "2026-02-01",
        createdAt: "2026-02-01T09:00:00Z",
        deletedAt: null,
      },
    ];

    expect(buildPortfolioHistory(items, values, lifecycle)).toEqual([
      {
        date: "2026-01-01",
        assetsMinor: 200_00,
        liabilitiesMinor: 50_00,
        netWorthMinor: 150_00,
      },
      {
        date: "2026-02-01",
        assetsMinor: 200_00,
        liabilitiesMinor: 0,
        netWorthMinor: 200_00,
      },
    ]);
  });

  it("ignores soft-deleted history events", () => {
    const values: HistoryValue[] = [
      {
        id: "v1",
        itemId: "cash",
        valueMinor: 100_00,
        effectiveAt: "2026-01-01T09:00:00Z",
        effectiveOn: "2026-01-01",
        createdAt: "2026-01-01T09:00:00Z",
        deletedAt: null,
      },
      {
        id: "v2",
        itemId: "cash",
        valueMinor: 999_00,
        effectiveAt: "2026-02-01T09:00:00Z",
        effectiveOn: "2026-02-01",
        createdAt: "2026-02-01T09:00:00Z",
        deletedAt: "2026-02-02T00:00:00Z",
      },
    ];
    expect(buildPortfolioHistory(items, values, statuses)).toEqual([
      {
        date: "2026-01-01",
        assetsMinor: 100_00,
        liabilitiesMinor: 0,
        netWorthMinor: 100_00,
      },
    ]);
  });

  it("adds exact range boundaries and carries recorded values forward", () => {
    const values: HistoryValue[] = [
      {
        id: "v1",
        itemId: "cash",
        valueMinor: 100_00,
        effectiveAt: "2026-01-01T09:00:00Z",
        effectiveOn: "2026-01-01",
        createdAt: "2026-01-01T09:00:00Z",
        deletedAt: null,
      },
      {
        id: "v2",
        itemId: "cash",
        valueMinor: 150_00,
        effectiveAt: "2026-03-01T09:00:00Z",
        effectiveOn: "2026-03-01",
        createdAt: "2026-03-01T09:00:00Z",
        deletedAt: null,
      },
    ];
    expect(
      buildPortfolioHistory(items, values, statuses, {
        from: "2026-02-01",
        to: "2026-04-01",
      }),
    ).toEqual([
      {
        date: "2026-02-01",
        assetsMinor: 100_00,
        liabilitiesMinor: 0,
        netWorthMinor: 100_00,
      },
      {
        date: "2026-03-01",
        assetsMinor: 150_00,
        liabilitiesMinor: 0,
        netWorthMinor: 150_00,
      },
      {
        date: "2026-04-01",
        assetsMinor: 150_00,
        liabilitiesMinor: 0,
        netWorthMinor: 150_00,
      },
    ]);
  });
});
