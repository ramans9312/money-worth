import type { FeedClient } from "./importer";
import { OpenfeedClient, type ClientConfig } from "./openfeed-client";
import { signAssertion } from "./signing";

export const BANKING_UNAVAILABLE =
  "Bank connections are not configured in this build. Manual entries and all on-device features still work.";

/** Rejects every call locally, so an unconfigured build cannot reach a bank API. */
class UnavailableClient implements FeedClient {
  readonly resource = "https://unconfigured.invalid";
  async grants(): Promise<string[]> {
    throw new Error(BANKING_UNAVAILABLE);
  }
  async get(): Promise<never> {
    throw new Error(BANKING_UNAVAILABLE);
  }
}

export function createBankingClient(
  credential: ClientConfig | null,
): FeedClient {
  return credential
    ? new OpenfeedClient(credential, signAssertion)
    : new UnavailableClient();
}
