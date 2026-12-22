import { bankingAvailable, bankingClient, bankingMode } from "./client";
import { BANKING_UNAVAILABLE, createBankingClient } from "./create-client";
import { openfeedCredential } from "./credential";
import { OpenfeedClient } from "./openfeed-client";

jest.mock("expo-crypto", () => ({}));

describe("unconfigured public build", () => {
  it("ships an empty credential and reports banking as unavailable", () => {
    expect(openfeedCredential).toBeNull();
    expect(bankingAvailable).toBe(false);
    expect(bankingMode).toBe(BANKING_UNAVAILABLE);
  });

  it("rejects every bank call without using the network", async () => {
    const original = globalThis.fetch;
    const fetcher = jest.fn();
    globalThis.fetch = fetcher as unknown as typeof fetch;
    try {
      await expect(bankingClient.grants()).rejects.toThrow(BANKING_UNAVAILABLE);
      await expect(
        bankingClient.get("/v1/banking/accounts", "grant"),
      ).rejects.toThrow(BANKING_UNAVAILABLE);
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });

  it("uses the real client only when a credential is supplied", () => {
    expect(
      createBankingClient({
        issuer: "https://auth.openfeed.example",
        resource: "https://api.openfeed.example",
        clientId: "test",
        appId: "test",
        kid: "test",
        privatePem: "test",
      }),
    ).toBeInstanceOf(OpenfeedClient);
  });
});
