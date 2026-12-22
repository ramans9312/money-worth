import type {
  DateRange,
  ItemStatus,
  NetWorthKind,
  PortfolioHistoryPoint,
} from "@/shared/models";

export interface HistoryItem {
  id: string;
  kind: NetWorthKind;
  deletedAt: string | null;
}

export interface HistoryValue {
  id: string;
  itemId: string;
  valueMinor: number;
  effectiveAt: string;
  effectiveOn: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface HistoryStatus {
  id: string;
  itemId: string;
  status: ItemStatus;
  effectiveAt: string;
  effectiveOn: string;
  createdAt: string;
  deletedAt: string | null;
}

export interface PortfolioSnapshotItem {
  itemId: string;
  kind: NetWorthKind;
  valueMinor: number;
  contributionMinor: number;
}

function latestForDate<
  T extends { effectiveOn: string; effectiveAt: string; createdAt: string },
>(records: T[], date: string): T | undefined {
  return records
    .filter((record) => record.effectiveOn <= date)
    .sort(
      (left, right) =>
        right.effectiveAt.localeCompare(left.effectiveAt) ||
        right.createdAt.localeCompare(left.createdAt),
    )[0];
}

export function buildPortfolioSnapshotItems(
  items: HistoryItem[],
  values: HistoryValue[],
  statuses: HistoryStatus[],
  date: string,
): PortfolioSnapshotItem[] {
  const activeValues = values.filter((value) => !value.deletedAt);
  const activeStatuses = statuses.filter((status) => !status.deletedAt);
  const snapshot: PortfolioSnapshotItem[] = [];

  for (const item of items.filter((candidate) => !candidate.deletedAt)) {
    const status = latestForDate(
      activeStatuses.filter((event) => event.itemId === item.id),
      date,
    );
    if (!status || status.status !== "active") continue;
    const value = latestForDate(
      activeValues.filter((event) => event.itemId === item.id),
      date,
    );
    if (!value) continue;
    snapshot.push({
      itemId: item.id,
      kind: item.kind,
      valueMinor: value.valueMinor,
      contributionMinor:
        item.kind === "asset" ? value.valueMinor : -value.valueMinor,
    });
  }
  return snapshot;
}

export function buildPortfolioSnapshot(
  items: HistoryItem[],
  values: HistoryValue[],
  statuses: HistoryStatus[],
  date: string,
): PortfolioHistoryPoint {
  const snapshot = buildPortfolioSnapshotItems(items, values, statuses, date);
  const assetsMinor = snapshot
    .filter((item) => item.kind === "asset")
    .reduce((sum, item) => sum + item.valueMinor, 0);
  const liabilitiesMinor = snapshot
    .filter((item) => item.kind === "liability")
    .reduce((sum, item) => sum + item.valueMinor, 0);
  return {
    date,
    assetsMinor,
    liabilitiesMinor,
    netWorthMinor: assetsMinor - liabilitiesMinor,
  };
}

export function buildPortfolioHistory(
  items: HistoryItem[],
  values: HistoryValue[],
  statuses: HistoryStatus[],
  range: DateRange = {},
): PortfolioHistoryPoint[] {
  const activeValues = values.filter((value) => !value.deletedAt);
  const activeStatuses = statuses.filter((status) => !status.deletedAt);
  const boundaryDates = [range.from, range.to].filter((date): date is string =>
    Boolean(date),
  );
  const dates = [
    ...new Set([
      ...activeValues.map((event) => event.effectiveOn),
      ...activeStatuses.map((event) => event.effectiveOn),
      ...boundaryDates,
    ]),
  ]
    .filter(
      (date) =>
        (!range.from || date >= range.from) && (!range.to || date <= range.to),
    )
    .sort();

  return dates.map((date) =>
    buildPortfolioSnapshot(items, activeValues, activeStatuses, date),
  );
}
