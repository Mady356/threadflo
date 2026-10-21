import type { ErpConnectionRow } from "./types";

/** Stable transport/company identity. Runtime facts such as lastVoucher do not
 * belong here. Persist with every job; never reinterpret old results using a
 * newly selected company or computer. */
export function connectionScope(c: ErpConnectionRow) {
  return JSON.stringify([c.provider, c.connection_mode, c.device_id,
    c.config.host ?? "127.0.0.1", c.config.port ?? 9000,
    c.config.company ?? null, c.config.companyGuid ?? c.config.expectedCompanyGuid ?? null]);
}
