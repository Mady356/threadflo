/** Contract for the shared independent authority. There is no issuer in the Bridge transport. */
export interface TallyResearchBinding {
  actorId: string;
  tenantId: string;
  businessId: string;
  provider: "tally.bridge";
  intentId: string;
  intentKind: "collection" | "connection_operation";
  connectionId: string | null;
  credentialEpoch: number | null;
}

export interface TallyBridgeAuthority {
  /** Validate the independently issued subject, audience, expiry and canonical request hash. */
  verifyInvocation(proof: string, requestSha256: string): Promise<TallyResearchBinding | null>;
  /** Check the original intent, current consent, requester permissions and credential epoch online. */
  isCurrent(binding: TallyResearchBinding): Promise<boolean>;
}
