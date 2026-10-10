import type { Connection } from "../types";
import { CloudProvider } from "./cloud";
import { LocalTestProvider } from "./local";
import type { MessagingProvider } from "./types";

let cloud: MessagingProvider = new CloudProvider();
const local = new LocalTestProvider();

/** The single place that turns a connection into a provider. */
export function providerFor(connection: Pick<Connection, "provider">): MessagingProvider {
  if (connection.provider === "local_test") {
    if (!localProviderAllowed()) throw Error("The local test provider is disabled in production.");
    return local;
  }
  return cloud;
}

export function localProviderAllowed() {
  return process.env.NODE_ENV !== "production" || process.env.THREADFLO_ALLOW_LOCAL_MESSAGING === "1";
}

export function setCloudProviderForTests(provider: MessagingProvider) {
  cloud = provider;
}

export type { MessagingProvider } from "./types";
