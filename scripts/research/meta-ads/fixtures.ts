/** SYNTHETIC accounts and cross-source evidence. No advertiser or customer data. */
import { MetaAccountSim, MetaGraphSim, metaTransport } from "./simulator";

export function buildMetaFixture() {
  const sim = new MetaGraphSim();
  const a = sim.addAccount(new MetaAccountSim("act_90071992547409931", { id: "810000000000001", name: "SYN Merchant A" }, { name: "SYN Saree India", currency: "INR", tz: "Asia/Kolkata", seed: 1 }));
  const b = sim.addAccount(new MetaAccountSim("act_90071992547409932", a.business, { name: "SYN Saree Export", currency: "USD", tz: "America/Los_Angeles", seed: 2 }));
  const c = sim.addAccount(new MetaAccountSim("act_90071992547409933", { id: "810000000000002", name: "SYN Merchant B" }, { name: "SYN Cotton", currency: "GBP", tz: "Europe/London", seed: 3 }));
  sim.token("SYN-TOKEN-A", ["ads_read"], [a.act, b.act]);
  sim.token("SYN-TOKEN-C", ["ads_read"], [c.act]);
  const credentials = (account = a) => ({ access_token: account === c ? "SYN-TOKEN-C" : "SYN-TOKEN-A", ad_account_id: account.act, business_id: account.business.id });
  return { sim, a, b, c, transport: metaTransport(sim), credentials };
}
