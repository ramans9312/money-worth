import { createBankingClient, BANKING_UNAVAILABLE } from "./create-client";
import { openfeedCredential } from "./credential";

export const bankingAvailable = openfeedCredential !== null;
export const bankingClient = createBankingClient(openfeedCredential);
export const bankingMode = bankingAvailable ? "Openfeed" : BANKING_UNAVAILABLE;
export const demoControls:
  | {
      setBehaviour: (value: "normal" | "empty" | "failed" | "slow") => void;
      settlePending: () => void;
      addBrokerTransfers: () => void;
    }
  | undefined = undefined;
