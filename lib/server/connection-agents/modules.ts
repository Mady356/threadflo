/** Every agent’s code, by its key. One file each under ./agents, so two people can work on two agents without touching the same file. */
import type { AgentModule } from "./module";
import { agent as ordersNeedYou } from "./agents/orders-need-you";
import { agent as canGoToday } from "./agents/can-go-today";
import { agent as saleNotRecorded } from "./agents/sale-not-recorded";
import { agent as customOrders } from "./agents/custom-orders";
import { agent as stockReasons } from "./agents/stock-reasons";
import { agent as notOnWebsite } from "./agents/not-on-website";
import { agent as listingCheck } from "./agents/listing-check";
import { agent as returnReasons } from "./agents/return-reasons";
import { agent as insideShopify } from "./agents/inside-shopify";
import { agent as failedDeliveries } from "./agents/failed-deliveries";
import { agent as parcelsNotMoving } from "./agents/parcels-not-moving";
import { agent as cameBack } from "./agents/came-back";
import { agent as cashOwed } from "./agents/cash-owed";
import { agent as weightCharges } from "./agents/weight-charges";
import { agent as riskyOrders } from "./agents/risky-orders";
import { agent as walletLow } from "./agents/wallet-low";
import { agent as followParcels } from "./agents/follow-parcels";
import { agent as payoutFile } from "./agents/payout-file";
import { agent as weightClaim } from "./agents/weight-claim";
import { agent as checkPayment } from "./agents/check-payment";
import { agent as onlinePayments } from "./agents/online-payments";
import { agent as questionedPayments } from "./agents/questioned-payments";
import { agent as refundsNotSent } from "./agents/refunds-not-sent";
import { agent as invoicesDisagree } from "./agents/invoices-disagree";
import { agent as bankLines } from "./agents/bank-lines";
import { agent as supplierBills } from "./agents/supplier-bills";
import { agent as sendingCosts } from "./agents/sending-costs";
import { agent as advertsSoldOut } from "./agents/adverts-sold-out";

export const MODULES: Record<string, AgentModule> = {
  "orders-need-you": ordersNeedYou,
  "can-go-today": canGoToday,
  "sale-not-recorded": saleNotRecorded,
  "custom-orders": customOrders,
  "stock-reasons": stockReasons,
  "not-on-website": notOnWebsite,
  "listing-check": listingCheck,
  "return-reasons": returnReasons,
  "inside-shopify": insideShopify,
  "failed-deliveries": failedDeliveries,
  "parcels-not-moving": parcelsNotMoving,
  "came-back": cameBack,
  "cash-owed": cashOwed,
  "weight-charges": weightCharges,
  "risky-orders": riskyOrders,
  "wallet-low": walletLow,
  "follow-parcels": followParcels,
  "payout-file": payoutFile,
  "weight-claim": weightClaim,
  "check-payment": checkPayment,
  "online-payments": onlinePayments,
  "questioned-payments": questionedPayments,
  "refunds-not-sent": refundsNotSent,
  "invoices-disagree": invoicesDisagree,
  "bank-lines": bankLines,
  "supplier-bills": supplierBills,
  "sending-costs": sendingCosts,
  "adverts-sold-out": advertsSoldOut,
};
