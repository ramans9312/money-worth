import { randomUUID } from "node:crypto";
import { OpenfeedClient, type ClientConfig } from "./openfeed-client";

jest.mock("expo-crypto", () => ({
  randomUUID: () => require("node:crypto").randomUUID(),
}));
const config: ClientConfig = {
  issuer: "https://auth.openfeed.example",
  resource: "https://api.openfeed.example",
  clientId: "app-test",
  appId: "test",
  kid: "test",
  privatePem: "test-only",
};
function response(status: number, data: Record<string, unknown>) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => data,
  } as unknown as Response;
}
function setup(handler: (url: string, init: RequestInit) => Response) {
  const sign = jest.fn(
    async (_pem: string, _kid: string, claims: Record<string, unknown>) =>
      JSON.stringify(claims),
  );
  const fetcher = jest.fn(
    async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).endsWith("openid-configuration"))
        return response(200, {
          issuer: config.issuer,
          token_endpoint: `${config.issuer}/token`,
        });
      return handler(String(url), init!);
    },
  );
  return {
    client: new OpenfeedClient(config, sign, fetcher as typeof fetch),
    sign,
    fetcher,
  };
}
describe("Openfeed machine authentication", () => {
  it("keeps cancellation active while reading the response body", async () => {
    const controller = new AbortController();
    let bodyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      bodyStarted = resolve;
    });
    const { client } = setup((url, init) => {
      if (url.endsWith("/token"))
        return response(200, {
          access_token: "test",
          token_type: "Bearer",
          expires_in: 3600,
        });
      const result = response(200, {});
      result.json = () =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(new Error("Aborted body")),
            { once: true },
          );
          bodyStarted();
        });
      return result;
    });
    const request = client.get(
      "/v1/banking/accounts",
      "grant",
      controller.signal,
    );
    await started;
    controller.abort();
    await expect(request).rejects.toThrow("Import cancelled");
  });
  it("signs fresh single-use assertions on token retries and requests banking scope with grant", async () => {
    const bodies: URLSearchParams[] = [];
    const { client, sign } = setup((url, init) => {
      if (url.endsWith("/token")) {
        bodies.push(new URLSearchParams(String(init.body)));
        return bodies.length === 1
          ? response(503, {})
          : response(200, {
              access_token: "opaque-test-token",
              token_type: "Bearer",
              expires_in: 3600,
            });
      }
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer opaque-test-token",
      );
      return response(200, { data: [], links: {} });
    });
    await client.get("/v1/banking/accounts", "grant-test");
    expect(sign).toHaveBeenCalledTimes(2);
    const assertions = bodies.map((b) =>
      JSON.parse(b.get("client_assertion")!),
    );
    expect(assertions[0].jti).not.toBe(assertions[1].jti);
    expect(assertions[1]).toMatchObject({
      iss: config.clientId,
      sub: config.clientId,
      aud: config.issuer,
    });
    expect(assertions[1].exp - assertions[1].iat).toBe(60);
    expect(bodies[1].get("grant_id")).toBe("grant-test");
    expect(bodies[1].get("scope")).toBe("openfeed-au:data:banking:read");
    expect(bodies[1].get("grant_type")).toBe("client_credentials");
  });
  it("caches opaque tokens and renews once when the resource rejects them", async () => {
    let tokens = 0,
      reads = 0;
    const { client, sign } = setup((url) => {
      if (url.endsWith("/token"))
        return response(200, {
          access_token: `opaque-${++tokens}`,
          token_type: "Bearer",
          expires_in: 3600,
        });
      return ++reads === 2
        ? response(401, { error: "invalid_token" })
        : response(200, { data: [] });
    });
    await client.get("/v1/banking/accounts", "grant-test");
    await client.get("/v1/banking/accounts", "grant-test");
    expect(sign).toHaveBeenCalledTimes(2);
    expect(reads).toBe(3);
  });
  it("rejects cross-origin URLs before signing or transmitting credentials", async () => {
    const { client, sign, fetcher } = setup(() => response(200, {}));
    await expect(
      client.get("https://elsewhere.invalid/v1/banking/accounts", randomUUID()),
    ).rejects.toThrow("Unexpected Openfeed address");
    expect(sign).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("reports revoked access and credit failures without leaking response bodies", async () => {
    for (const status of [402, 403]) {
      const { client } = setup((url) =>
        url.endsWith("/token")
          ? response(200, {
              access_token: "test",
              token_type: "Bearer",
              expires_in: 3600,
            })
          : response(status, { error: "secret account payload" }),
      );
      await expect(client.get("/v1/banking/accounts", "grant")).rejects.toThrow(
        status === 402 ? "developer credits" : "disclosure grant",
      );
    }
  });
});
