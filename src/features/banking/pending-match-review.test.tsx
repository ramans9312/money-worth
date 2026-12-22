import { render, screen, userEvent } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PendingMatchReview } from "./pending-match-review";
import { confirmPendingMatch } from "./pending-reconciliation";
import type { PendingMatchCandidate } from "./pending-match-candidates";
import type { ReviewTransaction } from "./repository";

// React Native's first lazy renderer/module load can exceed Jest's 5s default.
jest.setTimeout(15000);

jest.mock("expo-sqlite", () => ({ useSQLiteContext: () => ({}) }));
jest.mock("./pending-reconciliation", () => ({
  confirmPendingMatch: jest.fn(),
}));
jest.mock("@/shared/icons", () => ({ Icon: () => null }));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

const settled: ReviewTransaction = {
  id: "settled",
  source: "bank",
  account_id: "a",
  account_name: "Credit card",
  signed_minor: -3650,
  currency: "AUD",
  occurred_on: "2026-10-19",
  description: "Samplemart Samplewood groceries",
  source_note: null,
  status: "POSTED",
  attention: null,
  category_id: "groceries",
  state: "none",
  allocation_minor: 0,
  classification: "ordinary",
  note: null,
  needs_review: 0,
  duplicate_of: null,
  refund_of: null,
  aggregate_exclusion: null,
  discretionary_rule: null,
  rule_override: 1,
};
const match: PendingMatchCandidate = {
  settledId: "settled",
  pendingId: "pending",
  description: "Samplemart Samplewood",
  occurredOn: "2026-10-18",
  accountName: "Credit card",
  signedMinor: -3650,
  currency: "AUD",
  state: "partial",
  allocationMinor: 2000,
  archived: true,
  daysEarlier: 1,
  similarity: 0.85,
  version: "preview-version",
};
const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;

async function mount(candidates = [match]) {
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidation = jest
    .spyOn(queries, "invalidateQueries")
    .mockResolvedValue();
  const onMatched = jest.fn();
  const element = (items: PendingMatchCandidate[]) => (
    <QueryClientProvider client={queries}>
      <PendingMatchReview
        settled={settled}
        candidates={items}
        money={money}
        locale="en-AU"
        onMatched={onMatched}
      />
    </QueryClientProvider>
  );
  const rendered = await render(element(candidates));
  return {
    ...rendered,
    element,
    invalidation,
    onMatched,
    user: userEvent.setup(),
  };
}

describe("pending match comparison and confirmation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(confirmPendingMatch).mockResolvedValue();
  });

  it("compares both entries and the pending split, then confirms only after explicit selection", async () => {
    const { user, onMatched, invalidation } = await mount();
    await user.press(
      screen.getByRole("button", { name: "1 possible pending match" }),
    );
    expect(screen.getByText("Settled transaction")).toBeOnTheScreen();
    expect(
      screen.getByText("Samplemart Samplewood groceries"),
    ).toBeOnTheScreen();
    expect(screen.getByText("Samplemart Samplewood")).toBeOnTheScreen();
    expect(
      screen.getByText("Split · $20.00 discretionary of $36.50"),
    ).toBeOnTheScreen();
    expect(
      screen.getByText(/no longer returned by the bank/),
    ).toBeOnTheScreen();
    expect(
      screen.queryByRole("button", { name: "Match these transactions" }),
    ).not.toBeOnTheScreen();
    expect(confirmPendingMatch).not.toHaveBeenCalled();
    await user.press(
      screen.getByRole("button", { name: "Choose this pending transaction" }),
    );
    expect(
      screen.getByText(
        /settled choice will be replaced with the pending choice/,
      ),
    ).toBeOnTheScreen();
    expect(confirmPendingMatch).not.toHaveBeenCalled();
    await user.press(
      screen.getByRole("button", { name: "Match these transactions" }),
    );
    expect(confirmPendingMatch).toHaveBeenCalledWith(
      {},
      "settled",
      "pending",
      "preview-version",
    );
    expect(onMatched).toHaveBeenCalledTimes(1);
    expect(invalidation).toHaveBeenCalled();
    expect(
      screen.getByText(
        /Pending transaction matched. Only the settled entry counts/,
      ),
    ).toBeOnTheScreen();
  });

  it("lets the user leave the comparison without saving a match", async () => {
    const { user } = await mount([
      match,
      {
        ...match,
        pendingId: "other",
        description: "Another Samplemart visit",
        archived: false,
      },
    ]);
    await user.press(
      screen.getByRole("button", { name: "2 possible pending matches" }),
    );
    await user.press(
      screen.getAllByRole("button", {
        name: "Choose this pending transaction",
      })[1],
    );
    await user.press(screen.getByRole("button", { name: "Done" }));
    expect(confirmPendingMatch).not.toHaveBeenCalled();
    await user.press(
      screen.getByRole("button", { name: "2 possible pending matches" }),
    );
    expect(
      screen.queryByRole("button", { name: "Match these transactions" }),
    ).not.toBeOnTheScreen();
  });

  it("reports a stale preview and requires another choice instead of reporting success", async () => {
    jest
      .mocked(confirmPendingMatch)
      .mockRejectedValueOnce(
        new Error("These transactions changed. Review refreshed matches."),
      );
    const { user, onMatched, invalidation } = await mount();
    await user.press(
      screen.getByRole("button", { name: "1 possible pending match" }),
    );
    await user.press(
      screen.getByRole("button", { name: "Choose this pending transaction" }),
    );
    await user.press(
      screen.getByRole("button", { name: "Match these transactions" }),
    );
    expect(
      screen.getByText("These transactions changed. Review refreshed matches."),
    ).toBeOnTheScreen();
    expect(
      screen.queryByRole("button", { name: "Match these transactions" }),
    ).not.toBeOnTheScreen();
    expect(onMatched).not.toHaveBeenCalled();
    expect(invalidation).toHaveBeenCalledWith({
      queryKey: ["pending-match-candidates"],
    });
  });

  it("does not silently adopt a new decision/version while a previous choice is being confirmed", async () => {
    const { user, rerender, element } = await mount();
    await user.press(
      screen.getByRole("button", { name: "1 possible pending match" }),
    );
    await user.press(
      screen.getByRole("button", { name: "Choose this pending transaction" }),
    );
    await rerender(
      element([{ ...match, state: "full", version: "new-version" }]),
    );
    await user.press(
      screen.getByRole("button", { name: "Match these transactions" }),
    );
    expect(confirmPendingMatch).toHaveBeenCalledWith(
      {},
      "settled",
      "pending",
      "preview-version",
    );
  });

  it("shows no match action when there are no suggestions", async () => {
    await mount([]);
    expect(
      screen.queryByRole("button", { name: /possible pending/ }),
    ).not.toBeOnTheScreen();
    expect(confirmPendingMatch).not.toHaveBeenCalled();
  });
});
