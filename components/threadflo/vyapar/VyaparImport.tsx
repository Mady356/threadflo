"use client";
import { useRef, useState, type ReactNode } from "react";
import { useOSAccess } from "@/components/os/useOSAccess";
import { useOSStore } from "@/lib/os-store";
import { copyText, downloadFiles } from "@/lib/share/native";
import { writeCsv } from "@/lib/threadflo/csv";
import { masterLists } from "@/lib/threadflo/master-csv";
import { BackupError, openBackup, UnknownBackup } from "@/lib/vyapar/backup";
import { bring, check, sendTo, tally, type Send, type Sent } from "@/lib/vyapar/bring";
import { makeLists, partsOf, priceKinds, priceOf, roleOf, sheetToCheck, unknownPeople, type Choices, type LeftOut, type Price } from "@/lib/vyapar/lists";
import { readShop, type OldItem, type OldShop } from "@/lib/vyapar/shop";
import { readSqlite } from "@/lib/vyapar/sqlite";
import { ActionLink, Alert, Button, DirectoryRecord, Screen } from "../ui";
import "../list-import.css";
import "./vyapar.css";

const n = (count: number) => count.toLocaleString("en-IN");
const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
const many = (count: number, one: string, more = `${one}s`) => `${n(count)} ${count === 1 ? one : more}`;
const save = (name: string, rows: readonly (readonly unknown[])[]) => downloadFiles([new File([writeCsv(rows)], name, { type: "text/csv" })]);
const LEFT_OUT: Record<LeftOut["what"], (value: string) => string> = {
  price: (v) => `Price ${rupees(Number(v))} left out: Vyapar has no GST rate for it`,
  hsn: (v) => `HSN ${v} left out: it needs 4, 6 or 8 digits`,
  phone: (v) => `Phone ${v} is kept in the note`,
  gstin: (v) => `GSTIN ${v} is not valid, so it is kept in the note`,
};

type Step = { at: "pick" | "opening" | "found" } | { at: "unknown"; outline: string } | { at: "checking"; done: number; of: number } | { at: "ready" | "adding" | "done"; sent: Sent[] };

export function VyaparImportPage() {
  const store = useOSStore(), can = useOSAccess().functionAccess;
  if (!can.includes("manage_permissions")) return <Screen title="From Vyapar" back="/more" detail><Alert title="This area is hidden for your role" tone="watch" /></Screen>;
  if (!store.activeEntityId) return <Screen title="From Vyapar" back="/more/import-export" detail><Alert title="Choose a branch to import" tone="watch" /></Screen>;
  return <VyaparImport key={store.activeEntityId} entity={store.activeEntityId} branch={store.companyEntities.length > 1 ? store.companyEntities.find((e) => e.id === store.activeEntityId)?.name : undefined}
    items={can.includes("item_master_create")} people={can.includes("manage_people")} />;
}

export function VyaparImport({ entity, branch, items, people, send = sendTo(entity), example }: { entity: string; /** Named only when the business has more than one. */ branch?: string; items: boolean; people: boolean; send?: Send; /** A made-up shop to try, on the sample page. */ example?: OldShop }) {
  const [step, setStep] = useState<Step>({ at: "pick" }), [shop, setShop] = useState<OldShop | null>(null), [message, setMessage] = useState(""), [without, setWithout] = useState<LeftOut[]>([]), [checked, setChecked] = useState<Sent[]>([]);
  const [choose, setChoose] = useState<Choices>({ items, customers: people, suppliers: people, price: {}, others: "leave" }), file = useRef<HTMLInputElement>(null);
  const go = (next: Step) => { setMessage(""); setStep(next); window.scrollTo(0, 0); };
  const found = (s: OldShop) => { setShop(s); setChoose({ items, customers: people, suppliers: people, price: {}, others: "leave" }); go({ at: "found" }); };

  async function open(chosen: File) {
    go({ at: "opening" });
    await new Promise((shown) => setTimeout(shown, 60)); // Reading a large shop holds the page for a moment.
    try { found(readShop(readSqlite(await openBackup(chosen)))); }
    catch (e) {
      if (e instanceof UnknownBackup) return go({ at: "unknown", outline: e.outline });
      setStep({ at: "pick" }); setMessage(e instanceof BackupError ? e.message : "This backup could not be opened. Make a new one in Vyapar and try again.");
    }
  }
  async function look() {
    if (!shop) return;
    const open = choose.items ? priceKinds(shop).filter((k) => !choose.price[k.kind]) : [];
    if (open.length) { setMessage("Say whether the prices include GST."); document.getElementById(`vy-price-${open[0].kind}`)?.scrollIntoView({ block: "center" }); return; }
    const made = makeLists(shop, choose), parts = partsOf(made.lists), of = parts.reduce((sum, p) => sum + p.rows, 0);
    if (!of) { setMessage("Choose at least one list."); return; }
    setWithout(made.without); go({ at: "checking", done: 0, of });
    try { const sent = await check(entity, parts, send, (done) => setStep({ at: "checking", done, of })); setChecked(sent); go({ at: "ready", sent }); }
    catch (e) { setStep({ at: "found" }); setMessage((e as Error).message); }
  }
  async function add(sent: Sent[]) {
    let latest = sent; go({ at: "adding", sent });
    try { go({ at: "done", sent: await bring(sent, send, (all) => { latest = all; setStep({ at: "adding", sent: all }); }) }); }
    catch (e) { setStep({ at: "ready", sent: latest }); setMessage((e as Error).message); }
  }
  const trouble = message && <Alert title={message} tone="urgent" />;
  const saveSheet = shop && <Button onClick={() => save("Vyapar stock and balances to check.csv", sheetToCheck(shop))}>Save stock and balances</Button>;
  const page = (body: ReactNode, footer?: ReactNode, back?: () => void) => <Screen key={step.at} className="tf-import-task vy" detail title="From Vyapar" back={step.at === "pick" ? "/more/import-export" : undefined} onBack={back} footer={footer}>{body}</Screen>;

  if (step.at === "opening") return page(<Alert title="Opening the backup…">This can take a minute for a large shop.</Alert>);
  if (step.at === "checking") return page(<Progress title="Checking your lists…" done={step.done} of={step.of} note="Nothing is saved yet." />);
  if (step.at === "unknown") return page(<>
    <Alert title="Threadflo does not know this version of Vyapar yet" tone="watch">Nothing was read from the backup.</Alert>
    <p className="vy-say">Copy the names of its tables and send them to Threadflo. They say how the file is laid out. They hold no items, people or amounts.</p>
  </>, <CopyNames outline={step.outline} />, () => go({ at: "pick" }));

  if (step.at === "found" && shop) {
    const count = (role: "customer" | "supplier") => shop.people.filter((p) => roleOf(p, choose.others)[role]).length, others = unknownPeople(shop).length, stays: [string, number][] = [["Old sales", shop.sales], ["Old purchases", shop.purchases], ["Services and expenses", shop.aside.filter((a) => a.why === "service").length], ["Hidden items", shop.aside.filter((a) => a.why === "hidden").length]];
    return page(<>
      <Part title={shop.name || "Your shop in Vyapar"} note={branch && `Going to ${branch}`}>
        {items && shop.items.length > 0 && <Option on={choose.items} set={(v) => setChoose({ ...choose, items: v })} title={many(shop.items.length, "item")} note="Name, code, category, unit, HSN and sale price" />}
        {people && <Option on={choose.customers} set={(v) => setChoose({ ...choose, customers: v })} title={many(count("customer"), "customer")} note="Name, phone, address and GSTIN" />}
        {people && <Option on={choose.suppliers} set={(v) => setChoose({ ...choose, suppliers: v })} title={many(count("supplier"), "supplier")} note="Name, phone, address and GSTIN" />}
      </Part>
      {choose.items && priceKinds(shop).map((k, i) => <PriceQuestion key={k.kind} {...k} other={i > 0} answer={choose.price[k.kind]} set={(price) => { setMessage(""); setChoose({ ...choose, price: { ...choose.price, [k.kind]: price } }); }} />)}
      {people && others > 0 && <Part title={`${n(others)} ${others === 1 ? "person has" : "people have"} no sale or purchase`} note="Vyapar does not say whether they buy from you or sell to you." group>
        {([["leave", "Leave them out"], ["customer", "Bring them as customers"], ["supplier", "Bring them as suppliers"]] as const).map(([value, title]) => <Option key={value} group="others" on={choose.others === value} set={() => setChoose({ ...choose, others: value })} title={title} />)}
      </Part>}
      <Part title="Stays in Vyapar" note="Keep Vyapar for old bills and item photos. Stock and balances are not copied: save them as a sheet and check them by hand.">
        <dl>{stays.filter(([, amount]) => amount > 0).map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{n(amount)}</dd></div>)}</dl>{saveSheet}
      </Part>
    </>, <>{trouble}<Button variant="primary" onClick={() => void look()}>Check these lists</Button></>, () => go({ at: "pick" }));
  }

  if ((step.at === "ready" || step.at === "adding" || step.at === "done") && shop) {
    const lists = tally(step.sent, checked), sum = (of: (t: (typeof lists)[number]) => number) => lists.reduce((total, t) => total + of(t), 0), fresh = sum((t) => t.fresh), made = sum((t) => t.made), stuck = lists.flatMap((t) => t.look.map((row) => ({ ...row, kind: t.kind })));
    if (step.at === "adding") return page(<Progress title="Adding to Threadflo…" done={made} of={made + fresh} note="Keep this page open. If it closes, choose the same backup again and it carries on from here." />);
    const attention = stuck.length > 0 && <Part title={`${many(stuck.length, "row")} to look at`} note="These were not added. Nothing in Threadflo was changed.">
      <Long rows={stuck.map((row) => [row.name, row.why])} />
      <Button onClick={() => save("Vyapar rows to look at.csv", [["List", "Name", "Why"], ...stuck.map((row) => [masterLists[row.kind].label, row.name, row.why])])}>Save these rows</Button>
    </Part>;
    if (step.at === "done") return page(<>
      <Part title={made ? `${n(made)} added to Threadflo` : "Nothing new to add"} note="You can do this again any time. Only new ones are added.">
        {lists.filter((t) => t.made + t.already > 0).map((t) => <DirectoryRecord key={t.kind} name={masterLists[t.kind].label} detail={[t.made && `${n(t.made)} added`, t.already && `${n(t.already)} already there`].filter(Boolean).join(" · ")} href={masterLists[t.kind].href} />)}
      </Part>
      {attention}
      <Part title="Stock and balances" note="None were added. Save what Vyapar had, count the shelves, and agree balances with each person.">{saveSheet}</Part>
    </>, <ActionLink variant="primary" href="/more/import-export">Done</ActionLink>);
    return page(<>
      <Part title={made ? `${n(fresh)} still to add` : fresh ? `${n(fresh)} to add` : stuck.length ? "Nothing new to add" : "Everything here is already in Threadflo"} note={made ? `${n(made)} are saved.` : fresh ? "Nothing is saved until you add them." : undefined}>
        <dl>{lists.map((t) => <div key={t.kind}><dt>{masterLists[t.kind].label}</dt><dd>{[t.made && `${n(t.made)} added`, t.fresh && `${n(t.fresh)} new`, t.already && `${n(t.already)} already there`, t.look.length && `${n(t.look.length)} to look at`].filter(Boolean).join(" · ")}</dd></div>)}</dl>
      </Part>
      {attention}
      {fresh > 0 && without.length > 0 && <Part title={`${many(without.length, "detail")} Threadflo cannot use`} note="The item or person is still added."><Long rows={without.map((w) => [w.name, LEFT_OUT[w.what](w.value)])} /></Part>}
    </>, <>{trouble}{fresh ? <Button variant="primary" onClick={() => void add(step.sent)}>{made ? "Carry on" : `Add ${n(fresh)} to Threadflo`}</Button> : <ActionLink variant="primary" href="/more/import-export">Done</ActionLink>}</>, () => go({ at: "found" }));
  }

  return page(<>
    <Part title="Bring your items and people" note="Threadflo reads a Vyapar backup, so nobody types them again.">
      <ol className="vy-steps"><li>In Vyapar, open the menu and choose <b>Backup/Restore</b>.</li><li>Save a backup on this phone or computer.</li><li>Come back here and choose that file. Its name ends in <b>.vyb</b></li></ol>
    </Part>
    <p className="vy-say">The backup is opened on this phone or computer and is not uploaded. Only the lists you choose go to Threadflo.</p>
    {/* No "accept": phones do not know .vyb and would grey the file out. What is inside decides. */}
    <input ref={file} type="file" hidden aria-label="Vyapar backup" onChange={(e) => { const chosen = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (chosen) void open(chosen); }} />
  </>, <>{trouble}<Button variant="primary" onClick={() => file.current?.click()}>Choose the backup</Button>{example && <Button onClick={() => found(example)}>Try the made-up shop</Button>}</>);
}

const Part = ({ title, note, group, id, children }: { title: string; note?: ReactNode; group?: boolean; id?: string; children?: ReactNode }) => <section className="vy-part" id={id} role={group ? "radiogroup" : undefined} aria-label={group ? title : undefined}><h2>{title}</h2>{note && <p className="vy-say">{note}</p>}{children}</section>;
const Option = ({ group, on, set, title, note }: { group?: string; on: boolean; set: (on: boolean) => void; title: string; note?: string }) => <label className="vy-option"><input type={group ? "radio" : "checkbox"} name={group} checked={on} onChange={(e) => set(e.target.checked)} /><span><strong>{title}</strong>{note && <small>{note}</small>}</span></label>;
const Progress = ({ title, done, of, note }: { title: string; done: number; of: number; note: string }) => <Part title={title} note={note}><progress max={of} value={done} aria-label={title} /><p className="vy-say" role="status">{n(done)} of {n(of)}</p></Part>;

/** Asked with one of the shop's own items, because a wrong answer changes every price. */
function PriceQuestion({ kind, count, example, noRate, other, answer, set }: { kind: string; count: number; example: OldItem; noRate: number; other: boolean; answer?: Price; set: (price: Price) => void }) {
  const added = priceOf(example, "add"), name = `price-${kind}`;
  return <Part id={`vy-${name}`} group title={other ? `${many(count, "item is", "items are")} priced another way in Vyapar. Do these include GST?` : "Do the sale prices in Vyapar include GST?"} note={other ? undefined : "Threadflo keeps the price the customer pays, with GST."}>
    <Option group={name} on={answer === "with"} set={() => set("with")} title="Yes" note={`${example.name} stays ${rupees(example.price!)}`} />
    {added !== null && example.rate ? <Option group={name} on={answer === "add"} set={() => set("add")} title="No, add GST" note={`${example.name} goes from ${rupees(example.price!)} to ${rupees(added)} with ${example.rate}% GST${noRate ? `. ${many(noRate, "item has", "items have")} no GST rate and will come without a price` : ""}`} /> : null}
    <Option group={name} on={answer === "blank"} set={() => set("blank")} title={added !== null && example.rate ? "Leave prices out" : "No, leave prices out"} note="Add them later in Threadflo" />
  </Part>;
}
/** Long lists show their first rows; the rest open on a tap. */
function Long({ rows }: { rows: (readonly [string, string])[] }) {
  const [all, setAll] = useState(false), shown = all ? rows : rows.slice(0, 5);
  return <><ul className="vy-rows">{shown.map(([name, why], i) => <li key={i}><strong>{name}</strong><small>{why}</small></li>)}</ul>{rows.length > shown.length && <button type="button" className="vy-more" onClick={() => setAll(true)}>Show all {n(rows.length)}</button>}</>;
}
function CopyNames({ outline }: { outline: string }) {
  const [state, setState] = useState("");
  return <><Button variant="primary" onClick={async () => setState((await copyText(outline)) ? "Copied" : "")}>{state || "Copy the table names"}</Button><Button onClick={() => downloadFiles([new File([outline], "Vyapar table names.txt", { type: "text/plain" })])}>Save them as a file</Button></>;
}
