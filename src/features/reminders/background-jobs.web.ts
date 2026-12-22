import type { BackgroundJobs } from "./background-jobs";
export const backgroundJobs: BackgroundJobs = {
  supported: false,
  schedule: async () => false,
  cancel: async () => undefined,
};
