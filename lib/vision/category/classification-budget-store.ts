import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import type {
  ClassificationReceipt,
  ClassificationStore,
} from "./classification-provider";
import { MAX_REQUEST_RESERVATION_USD } from "./classification-provider";
const maxMicros = Math.ceil(MAX_REQUEST_RESERVATION_USD * 1e6);
/** One SQLite ledger for all local jobs/processes. Hosted workers use matching PostgreSQL RPCs. */
export class BudgetClassificationStore implements ClassificationStore {
  readonly db: DatabaseSync;
  constructor(
    file: string,
    readonly epoch: string,
    limitUsd: number,
    prepaidAvailableUsd: number,
  ) {
    if (
      !Number.isFinite(limitUsd) ||
      limitUsd <= 0 ||
      limitUsd > 5 ||
      !Number.isFinite(prepaidAvailableUsd) ||
      prepaidAvailableUsd < limitUsd
    )
      throw Error("budget_not_funded");
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    chmodSync(file, 0o600);
    this.db.exec(
      "pragma journal_mode=WAL;pragma synchronous=FULL;pragma busy_timeout=30000;create table if not exists visual_budget_epochs(id text primary key,limit_micros integer not null,prepaid_micros integer not null);create table if not exists visual_budget_requests(epoch text not null,request_key text not null,held_micros integer not null,spent_micros integer not null,receipt text not null,primary key(epoch,request_key),foreign key(epoch) references visual_budget_epochs(id));",
    );
    this.db
      .prepare("insert or ignore into visual_budget_epochs values(?,?,?)")
      .run(
        epoch,
        Math.floor(limitUsd * 1e6),
        Math.floor(prepaidAvailableUsd * 1e6),
      );
    const r = this.db
      .prepare("select * from visual_budget_epochs where id=?")
      .get(epoch) as any;
    if (r.limit_micros !== Math.floor(limitUsd * 1e6))
      throw Error("budget_epoch_limit_immutable");
  }
  private transaction<T>(work: () => T): T {
    this.db.exec("begin immediate");
    try {
      const value = work();
      this.db.exec("commit");
      return value;
    } catch (e) {
      this.db.exec("rollback");
      throw e;
    }
  }
  async get(key: string) {
    const row = this.db
      .prepare(
        "select receipt from visual_budget_requests where epoch=? and request_key=?",
      )
      .get(this.epoch, key) as any;
    return row ? (JSON.parse(row.receipt) as ClassificationReceipt) : null;
  }
  async reserve(record: ClassificationReceipt) {
    if (record.status !== "intent") throw Error("reservation_requires_intent");
    return this.transaction(() => {
      if (
        this.db
          .prepare(
            "select 1 from visual_budget_requests where epoch=? and request_key=?",
          )
          .get(this.epoch, record.key)
      )
        return false;
      const b = this.snapshot();
      if (b.heldMicros + b.spentMicros + maxMicros > b.limitMicros)
        throw Error("aggregate_classification_budget_exhausted");
      this.db
        .prepare("insert into visual_budget_requests values(?,?,?,0,?)")
        .run(this.epoch, record.key, maxMicros, JSON.stringify(record));
      return true;
    });
  }
  async checkpoint(record: ClassificationReceipt) {
    this.transaction(() => {
      const old = this.db
        .prepare(
          "select receipt from visual_budget_requests where epoch=? and request_key=?",
        )
        .get(this.epoch, record.key) as any;
      if (!old) throw Error("reservation_missing");
      const p = JSON.parse(old.receipt);
      if (
        p.status !== "intent" ||
        JSON.stringify(p.request) !== JSON.stringify(record.request)
      )
        throw Error("receipt_immutable");
      this.db
        .prepare(
          "update visual_budget_requests set receipt=? where epoch=? and request_key=?",
        )
        .run(JSON.stringify(record), this.epoch, record.key);
    });
  }
  async put(record: ClassificationReceipt) {
    this.transaction(() => {
      const row = this.db
        .prepare(
          "select * from visual_budget_requests where epoch=? and request_key=?",
        )
        .get(this.epoch, record.key) as any;
      if (!row) throw Error("reservation_missing");
      const prior = JSON.parse(row.receipt);
      if (prior.status !== "intent") {
        if (JSON.stringify(prior) === JSON.stringify(record)) return;
        throw Error("receipt_terminal_immutable");
      }
      if (JSON.stringify(prior.request) !== JSON.stringify(record.request))
        throw Error("request_immutable");
      const completed =
        record.status === "completed" &&
        Number.isSafeInteger(record.inputTokens) &&
        record.inputTokens! >= 0 &&
        record.inputTokens! <= 65536 &&
        record.modelReported === record.modelRequested;
      if (record.status === "completed" && !completed)
        throw Error("invalid_completed_receipt");
      const charge = completed ? Math.ceil(record.inputTokens! * 0.042) : 0;
      if (charge > row.held_micros)
        throw Error("provider_cost_exceeds_reservation");
      // Failed and ambiguous dispatches retain their full hold until evidence-backed reconciliation.
      this.db
        .prepare(
          "update visual_budget_requests set receipt=?,spent_micros=?,held_micros=? where epoch=? and request_key=?",
        )
        .run(
          JSON.stringify(record),
          charge,
          completed ? 0 : row.held_micros,
          this.epoch,
          record.key,
        );
    });
  }
  reconcile(
    key: string,
    evidence: {
      providerRequestId: string;
      chargedMicros: number;
      explanation: string;
    },
  ) {
    return this.transaction(() => {
      const row = this.db
        .prepare(
          "select * from visual_budget_requests where epoch=? and request_key=?",
        )
        .get(this.epoch, key) as any;
      if (!row) throw Error("reservation_missing");
      const receipt = JSON.parse(row.receipt);
      if (receipt.reconciliation) throw Error("already_reconciled");
      if (
        !["http_error", "unknown_dispatch", "intent"].includes(
          receipt.status,
        ) ||
        !evidence.providerRequestId ||
        evidence.explanation.length < 12 ||
        !Number.isSafeInteger(evidence.chargedMicros) ||
        evidence.chargedMicros < 0 ||
        evidence.chargedMicros > row.held_micros
      )
        throw Error("reconciliation_evidence_required");
      receipt.reconciliation = { ...evidence, at: new Date().toISOString() };
      this.db
        .prepare(
          "update visual_budget_requests set held_micros=0,spent_micros=?,receipt=? where epoch=? and request_key=?",
        )
        .run(evidence.chargedMicros, JSON.stringify(receipt), this.epoch, key);
      // Retain the original cache error/intent. Reconciliation releases money, never authorizes a retry.
    });
  }
  snapshot() {
    const b = this.db
      .prepare("select limit_micros from visual_budget_epochs where id=?")
      .get(this.epoch) as any;
    const a = this.db
      .prepare(
        "select coalesce(sum(held_micros),0) held,coalesce(sum(spent_micros),0) spent,count(*) calls from visual_budget_requests where epoch=?",
      )
      .get(this.epoch) as any;
    return {
      limitMicros: b.limit_micros,
      heldMicros: a.held,
      spentMicros: a.spent,
      calls: a.calls,
    };
  }
  receipts() {
    return (
      this.db
        .prepare(
          "select receipt from visual_budget_requests where epoch=? order by rowid",
        )
        .all(this.epoch) as any[]
    ).map((x) => JSON.parse(x.receipt) as ClassificationReceipt);
  }
  close() {
    this.db.close();
  }
}
