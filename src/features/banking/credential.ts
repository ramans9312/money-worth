import type { ClientConfig } from "./openfeed-client";

/**
 * Public stub: no bank connection. Metro substitutes the git-ignored file made
 * by `npm run openfeed:prepare` only when MONEYWORTH_PRIVATE_BUILD=1.
 * Never put a real value here.
 */
export const openfeedCredential: ClientConfig | null = null;
