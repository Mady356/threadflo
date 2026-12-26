import { useState } from "react";
import { createRoot } from "react-dom/client";
import { BridgeBrand } from "../../components/bridge/desktop/Chrome";
import { ZohoScreen, type ZohoScreenModel } from "../../components/bridge/desktop/ZohoWorkspace";

type Row = [title: string, detail?: string, status?: string];
type Action = [label: string, role?: "primary" | "secondary" | "contextual" | "destructive", disabled?: boolean];
type State = { title: string; heading?: string; text?: string[]; rows?: Row[]; search?: [string, string]; note?: string; actions?: Action[]; top?: Action };
const company = "Threadflo Test Textiles";
const review = "Review accounting setup";
const mappings: Row = ["Suggested mappings", "Accounts, taxes and existing record links", "View all ›"];
const states: Record<string, State> = {
  "2910:9560": { title: "Zoho Books", rows: [["Status", "", "Not connected"]], note: "Connect your Zoho Books account to Threadflo.", actions: [["Connect Zoho Books", "primary"]] },
  "2910:9591": { title: "Zoho Books", heading: "Waiting for authorization", text: ["Complete sign-in and consent in the Zoho browser window.", "This screen updates automatically after authorization."], top: ["Cancel", "contextual"], actions: [["Open Zoho again"]] },
  "2910:9615": { title: "Select organization", text: ["Choose the Zoho Books organization for this Threadflo workspace."], rows: [[company, "India · INR", "Selected"], ["Sample Textiles", "India · INR", "Select ›"]], actions: [["Continue", "primary"]] },
  "2910:9649": { title: "Zoho Books", rows: [["Status", "", "Connected"], ["Organization", `${company} · India · INR`, "Selected"], ["Account mapping", "Review before enabling sync", "Review ›"]] },
  "2910:9689": { title: "Zoho Books", heading: "Setup unavailable", text: ["Zoho Books is not available for this workspace yet.", "Contact Threadflo support to enable the connection."], actions: [["Try again"]] },
  "2915:10204": { title: review, text: ["Threadflo found suggested matches. Only 2 decisions need your attention."], heading: "Needs attention · 2", rows: [["Sales account", "Two possible income accounts", "Choose ›"], ["Supplier · Sharma Textiles", "Two possible existing vendor records", "Choose ›"], mappings], actions: [["Review & continue", "primary", true], ["Finish later"]] },
  "2915:10260": { title: "Choose sales account", text: ["Which existing Zoho account should receive sales from Threadflo?"], search: ["Search accounts", "Sales"], rows: [["Sales", "Income", "Select ›"], ["Retail Sales", "Income", "Select ›"]], actions: [["Confirm selection", "primary", true]] },
  "2915:10298": { title: "Review synchronization", rows: [["Organization", `${company} · India · INR`, "Selected"], ["Accounting setup", "All required mappings reviewed and approved", "Review ›"], ["Connection", "Cloud accounting", "Ready"]], note: "New supported Threadflo transactions will be sent to this organization. Zoho synchronization can continue when Bridge is closed.", actions: [["Enable sync", "primary"], ["Review mappings"]] },
  "2915:10344": { title: "Zoho Books", rows: [["Connection", company, "Connected"], ["Accounting sync", "New transactions", "Active"], ["Accounting setup", "Approved accounts, taxes and record links", "Manage ›"], ["Sync activity", "Last successful sync · just now", "View ›"]], actions: [["Pause sync"], ["Disconnect", "contextual"]] },
  "2915:10393": { title: "Sync activity", rows: [["Sale · INV-1042", "26 Nov, 10:05 pm", "Synced"], ["Purchase · PUR-1042", "26 Nov, 10:03 pm", "Synced"], ["Sales return · RET-0012", "26 Nov, 10:01 pm", "Review ›"]], note: "Records with errors remain in the activity list until resolved." },
  "2915:10432": { title: "Review sync issue", heading: "Sales return · RET-0012", rows: [["Status", "Account mapping requires review", "Needs attention"], ["Destination", company, "Zoho Books"]], note: "Correct the mapping and retry the same transaction. Do not create a duplicate.", actions: [["Review mapping", "primary"], ["Retry sync", "secondary", true]] },
  "2915:10472": { title: "Disconnect Zoho Books", heading: `Disconnect ${company}?`, text: ["New synchronization will stop. Existing accounting records remain in Zoho Books."], note: "Resolve any pending sync jobs before disconnecting.", actions: [["Disconnect", "destructive"], ["Cancel"]] },
  "2923:10069": { title: "Preparing accounting setup", heading: "Reading Zoho Books records…", text: ["Finding existing accounts, tax groups, customers, suppliers and items.", "Nothing is being written to your accounting system."], actions: [["Cancel", "contextual"]] },
  "2923:10093": { title: review, heading: "All required matches found", text: ["No decisions need your attention. Review the proposed matches before enabling sync."], rows: [mappings], actions: [["Review & continue", "primary"], ["Finish later"]] },
  "2923:10126": { title: "Review all mappings", text: ["Confirm these destinations and existing record links before continuing."], rows: [["Accounts and payments", "Sales · Purchases · Cash · HDFC Bank", "Review ›"], ["GST taxes and groups", "Matched existing Zoho tax IDs", "Review ›"], ["Customers and suppliers", "Matched existing Zoho contact IDs", "Review ›"], ["Items", "Matched existing Zoho item IDs", "Review ›"]], note: "Expand any group to inspect or change each exact match.", actions: [["Approve mappings", "primary"], ["Finish later"]] },
  "2923:10178": { title: "Choose supplier", heading: "Sharma Textiles", text: ["Choose the existing Zoho vendor that matches this supplier."], search: ["Search vendors", "Sharma"], rows: [["Sharma Textiles", "Kolkata · GSTIN ending 1Z5", "Select ›"], ["Sharma Textile Traders", "Surat · GSTIN ending 2Z8", "Select ›"]], note: "If neither matches, leave unresolved. No duplicate vendor is created.", actions: [["Confirm selection", "primary", true], ["Resolve later"]] },
  "2923:10221": { title: "Could not read accounting setup", heading: "Could not load existing records", text: ["Check your connection to Zoho Books and try again.", "Synchronization remains off until required mappings are reviewed."], actions: [["Try again", "primary"], ["Finish later"]] },
  "2923:10248": { title: "Items", text: ["Review existing Zoho items matched to Threadflo records."], search: ["Search items", "KT-104"], rows: [["KT-104 · Cotton Kurta", "Zoho: Cotton Kurta KT-104", "Change ›"], ["KT-105 · Silk Kurta", "Zoho: Silk Kurta KT-105", "Change ›"]], note: "Unmatched items must be resolved before affected records are posted.", actions: [["Done", "primary"]] },
};

const frame = new URLSearchParams(location.search).get("frame") || "";
const sample = states[frame];
function Fixture() {
  const [search, setSearch] = useState(sample.search?.[1] || "");
  const noop = () => {};
  const action = ([label, role, disabled]: Action) => ({ label, role, activate: disabled ? undefined : noop });
  const model: ZohoScreenModel = {
    title: sample.title, heading: sample.heading, text: sample.text,
    rows: sample.rows?.map(([title, detail, status]) => ({ title, detail, status })),
    search: sample.search ? { label: sample.search[0], value: search, change: setSearch } : undefined,
    footer: sample.note && <p className="bd-muted">{sample.note}</p>,
    actions: sample.actions?.map(action),
    headerAction: sample.top && action(sample.top),
  };
  return <div className="br-root bd-root">
    <aside className="bd-side"><BridgeBrand /><nav><button>Printers &amp; Queue</button><button aria-current="page">ERP Connections</button></nav>
      <footer><span><i className="online" />Bridge connected</span><div><small>v0.5.2</small><button>Settings</button></div></footer>
    </aside>
    <main className="bd-content"><ZohoScreen model={model} back={sample.top ? undefined : noop} /></main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
