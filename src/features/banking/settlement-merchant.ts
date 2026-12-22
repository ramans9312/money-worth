import type { SourceRecord } from "./normalise";

const REGION = "(?:nsw|ns|qld|ql|vic|vi|tas|ta|act|wa|sa|nt)";
const REGION_ALIASES: Record<string, string> = {
  ns: "nsw",
  ql: "qld",
  vi: "vic",
  ta: "tas",
};

function executionInstant(value: unknown): number | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    )
  )
    return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}

function labels(values: unknown[], normalise: (value: unknown) => string) {
  return values.flatMap((value) => {
    const label = normalise(value);
    if (!label) return [];
    const variants: { name: string; region: string | null }[] = [
      { name: label, region: null },
    ];
    // CBA uses NS/QL/VI etc. in card settlement descriptors. Preserve store
    // numbers and suburb spelling; strip only a terminal bank location field.
    const suffix = label.match(new RegExp(`\\s+(${REGION})$`));
    if (suffix)
      variants.push({
        name: label.slice(0, -suffix[0].length),
        region: REGION_ALIASES[suffix[1]] ?? suffix[1],
      });
    // Fixed-width raw descriptors can run the location and suffix together.
    // Require the bank's padded layout and a store identifier for this case.
    if (
      typeof value === "string" &&
      /\s{2,}/.test(value) &&
      /\b\d{3,}\b/.test(label)
    ) {
      const attached = label.match(
        new RegExp(`([a-z]{3,})(${REGION}|australia|aus|au)$`),
      );
      if (attached)
        variants.push({
          name: label.slice(0, -attached[2].length),
          region: /^(au|aus|australia)$/.test(attached[2])
            ? null
            : (REGION_ALIASES[attached[2]] ?? attached[2]),
        });
    }
    return variants.filter(
      ({ name: variant }) =>
        variant.length >= 8 &&
        variant.split(" ").length >= 2 &&
        /[a-z]{3}/.test(variant),
    );
  });
}

/** Additional evidence for CBA's changing card location suffixes, not fuzzy names. */
export function sameCbaSettlementMerchant(
  provider: string,
  pending: {
    merchant: string | null;
    description: string;
    record: SourceRecord;
  },
  settled: {
    merchant: string | null;
    description: string;
    record: SourceRecord;
  },
  normalise: (value: unknown) => string,
) {
  if (
    !/^(CommBank|Commonwealth Bank)$/i.test(provider) ||
    pending.record.transactionType !== "PAYMENT" ||
    settled.record.transactionType !== "PAYMENT"
  )
    return false;
  const pendingReference = pending.record.reference,
    settledReference = settled.record.reference;
  if (
    typeof pendingReference === "string" &&
    typeof settledReference === "string" &&
    pendingReference.trim() &&
    settledReference.trim() &&
    pendingReference.trim() !== settledReference.trim()
  )
    return false;
  const pendingTime = executionInstant(pending.record.executionDateTime),
    settledTime = executionInstant(settled.record.executionDateTime);
  if (
    pendingTime === null ||
    settledTime === null ||
    Math.abs(pendingTime - settledTime) > 1000
  )
    return false;
  const names = (fact: typeof pending) =>
    labels(
      [
        fact.merchant,
        fact.record.merchantName,
        fact.description,
        fact.record.description,
      ],
      normalise,
    );
  const left = names(pending),
    right = names(settled);
  const leftRegions = new Set(
    left.flatMap(({ region }) => (region ? [region] : [])),
  );
  const rightRegions = new Set(
    right.flatMap(({ region }) => (region ? [region] : [])),
  );
  if (
    leftRegions.size &&
    rightRegions.size &&
    ![...leftRegions].some((region) => rightRegions.has(region))
  )
    return false;
  const leftNames = new Set(left.map(({ name }) => name));
  return right.some(({ name }) => leftNames.has(name));
}
