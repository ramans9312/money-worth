import { randomUUID } from "expo-crypto";
import type { FeedClient, FeedPage } from "./importer";
import type { SourceRecord } from "./normalise";

export interface ClientConfig {
  issuer: string;
  resource: string;
  clientId: string;
  appId: string;
  kid: string;
  privatePem: string;
}
export class OpenfeedError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(
      status === 402
        ? "Openfeed data access is paused. Check developer credits."
        : status === 403
          ? "Bank access was denied. Review the MoneyWorth disclosure grant in Openfeed."
          : status === 401
            ? "Openfeed authentication failed. Check the registered signing key and try reconnecting."
            : `Openfeed request failed (${status}, ${code}). Retry the import.`,
    );
  }
}
type Signer = (
  pem: string,
  kid: string,
  claims: Record<string, unknown>,
) => Promise<string>;
interface Token {
  value: string;
  expires: number;
}

export class OpenfeedClient implements FeedClient {
  readonly resource: string;
  private discovery?: { issuer: string; token_endpoint: string };
  private tokens = new Map<string, Token>();
  constructor(
    private config: ClientConfig,
    private sign: Signer,
    private fetcher: typeof fetch = fetch,
  ) {
    this.resource = config.resource;
    if (
      new URL(config.issuer).protocol !== "https:" ||
      new URL(config.resource).protocol !== "https:"
    )
      throw new Error("Openfeed requires HTTPS endpoints.");
  }

  private safeUrl(path: string, origin: string) {
    const url = new URL(path, origin);
    if (
      url.origin !== new URL(origin).origin ||
      url.protocol !== "https:" ||
      url.hash ||
      url.username ||
      url.password
    )
      throw new Error("Unexpected Openfeed address.");
    return url.toString();
  }

  private async request(
    url: string,
    init: RequestInit | (() => Promise<RequestInit>),
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new Error("Import cancelled.");
      // A client assertion is single-use; retries must sign a new jti and expiry.
      const attemptInit = typeof init === "function" ? await init() : init;
      if (signal?.aborted) throw new Error("Import cancelled.");
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal?.addEventListener("abort", cancel, { once: true });
      const timeout = setTimeout(cancel, 25000);
      let response: Response;
      let data: Record<string, unknown>;
      try {
        response = await this.fetcher(url, {
          ...attemptInit,
          redirect: "error",
          signal: controller.signal,
        });
        const parsed: unknown = await response.json().catch((error) => {
          if (error instanceof SyntaxError || error?.name === "SyntaxError")
            return {};
          throw error;
        });
        data =
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
      } catch {
        if (signal?.aborted || attempt === 2)
          throw new Error(
            signal?.aborted
              ? "Import cancelled."
              : "Openfeed is unavailable or the request timed out. Retry when online.",
          );
        await this.delay(500 * (attempt + 1), signal);
        continue;
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", cancel);
      }
      if (response.ok) return data;
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        const header = response.headers.get("Retry-After");
        const retry = header
          ? /^\d+$/.test(header)
            ? Number(header) * 1000
            : Date.parse(header) - Date.now()
          : 500 * (attempt + 1);
        await this.delay(
          Math.max(500, Math.min(15000, Number.isFinite(retry) ? retry : 1000)),
          signal,
        );
        continue;
      }
      const raw = data.error ?? data.code;
      throw new OpenfeedError(
        response.status,
        typeof raw === "string" && /^[a-z_]+$/.test(raw)
          ? raw
          : "request_failed",
      );
    }
    throw new Error("Openfeed retry limit reached.");
  }

  private delay(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("Import cancelled."));
        return;
      }
      const cancel = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        reject(new Error("Import cancelled."));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      signal?.addEventListener("abort", cancel, { once: true });
    });
  }

  private async token(
    grant: string,
    signal?: AbortSignal,
    renew = false,
  ): Promise<string> {
    const cached = this.tokens.get(grant);
    if (!renew && cached && cached.expires > Date.now() + 60000)
      return cached.value;
    if (!this.discovery) {
      const doc = await this.request(
        this.safeUrl("/.well-known/openid-configuration", this.config.issuer),
        { headers: { Accept: "application/json" } },
        signal,
      );
      if (
        doc.issuer !== this.config.issuer ||
        typeof doc.token_endpoint !== "string"
      )
        throw new Error(
          "Openfeed discovery does not match the configured issuer.",
        );
      this.discovery = {
        issuer: doc.issuer,
        token_endpoint: this.safeUrl(doc.token_endpoint, this.config.issuer),
      };
    }
    const discovery = this.discovery;
    const data = await this.request(
      this.discovery.token_endpoint,
      async () => {
        const now = Math.floor(Date.now() / 1000);
        const assertion = await this.sign(
          this.config.privatePem,
          this.config.kid,
          {
            iss: this.config.clientId,
            sub: this.config.clientId,
            aud: discovery.issuer,
            iat: now,
            exp: now + 60,
            jti: randomUUID(),
          },
        );
        const body = new URLSearchParams({
          client_id: this.config.clientId,
          client_assertion_type:
            "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          client_assertion: assertion,
          grant_type: "client_credentials",
          resource: this.resource,
          scope: grant
            ? "openfeed-au:data:banking:read"
            : "openfeed-au:app:all:read openfeed-au:grant:all:list",
          ...(grant ? { grant_id: grant } : {}),
        });
        return {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: body.toString(),
        };
      },
      signal,
    );
    if (
      typeof data.access_token !== "string" ||
      typeof data.token_type !== "string" ||
      data.token_type.toLowerCase() !== "bearer"
    )
      throw new Error("Unexpected Openfeed machine token response.");
    const lifetime =
      typeof data.expires_in === "number" && data.expires_in > 0
        ? data.expires_in
        : 60;
    this.tokens.set(grant, {
      value: data.access_token,
      expires: Date.now() + lifetime * 1000,
    });
    return data.access_token;
  }

  async get(
    path: string,
    grantId: string,
    signal?: AbortSignal,
  ): Promise<FeedPage> {
    const url = this.safeUrl(path, this.resource);
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.token(grantId, signal, attempt === 1);
      try {
        const body = await this.request(
          url,
          {
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${token}`,
            },
          },
          signal,
        );
        if (
          !Array.isArray(body.data) ||
          body.data.some(
            (row) => !row || typeof row !== "object" || Array.isArray(row),
          )
        )
          throw new Error("Unexpected Openfeed collection response.");
        const links = body.links as { next?: unknown } | undefined;
        if (links?.next != null && typeof links.next !== "string")
          throw new Error("Unexpected Openfeed pagination response.");
        return {
          data: body.data as SourceRecord[],
          next:
            typeof links?.next === "string" && links.next ? links.next : null,
        };
      } catch (error) {
        if (
          !(error instanceof OpenfeedError) ||
          error.status !== 401 ||
          attempt
        )
          throw error;
      }
    }
    throw new Error("Openfeed token renewal failed.");
  }

  async grants(signal?: AbortSignal): Promise<string[]> {
    const result: string[] = [],
      seen = new Set<string>();
    let next: string | null = "/v1/app/grants?limit=1000&offset=0";
    while (next) {
      const absolute = this.safeUrl(next, this.resource);
      if (seen.has(absolute) || seen.size >= 1000)
        throw new Error("Repeated Openfeed grant pages.");
      seen.add(absolute);
      const page = await this.get(next, "", signal);
      for (const item of page.data) {
        if (typeof item.id !== "string")
          throw new Error("Unexpected grant identifier.");
        result.push(item.id);
      }
      if (
        page.next &&
        new URL(page.next, absolute).pathname !== "/v1/app/grants"
      )
        throw new Error("Unexpected grant pagination address.");
      next = page.next;
    }
    return [...new Set(result)];
  }
}
