import { AsyncLocalStorage } from "node:async_hooks";

export const providerOperation = new AsyncLocalStorage<string>();
