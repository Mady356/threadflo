"use client";
import { useState } from "react";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import { parseCsv } from "@/lib/threadflo/csv";
import { Alert, Button, Field, Row } from "./ui";

export function ListImport() {
  const s = useOSStore(), access = useOSAccess();
  const [kind, setKind] = useState("items"), [rows, setRows] = useState<Record<string,string>[]>([]), [error, setError] = useState(""), [message, setMessage] = useState("");
  const allowed = access.functionAccess.includes(kind === "items" ? "item_master_create" : "manage_people");
  async function read(file: File) {
    setRows([]); setError(""); setMessage("");
    try {
      if (file.size > 2_000_000) throw new Error("Choose a CSV smaller than 2 MB.");
      const parsed = parseCsv(await file.text());
      if (!parsed.length || parsed.length > 500) throw new Error("Import between 1 and 500 rows at a time.");
      const seen = new Set<string>();
      parsed.forEach((row, i) => {
        if (!row.name) throw new Error(`Row ${i + 2}: Name is required.`);
        const identity = (kind === "items" ? row.code || row.name : row.phone || row.name).toLowerCase();
        if (seen.has(identity)) throw new Error(`Row ${i + 2}: duplicate code, phone or name in this file.`);
        seen.add(identity);
        if (kind === "items") {
          if (s.itemMasters.some(item => row.code ? item.business_item_code?.toLowerCase() === row.code.toLowerCase() : item.item_name.toLowerCase() === row.name.toLowerCase())) throw new Error(`Row ${i + 2}: item already exists. Edit it in Item Master.`);
          if (row.price && (!Number.isFinite(Number(row.price)) || Number(row.price) < 0)) throw new Error(`Row ${i + 2}: Price must be zero or greater.`);
        } else if (s.parties.some(party => party.party_type === kind && (row.phone ? party.phone === row.phone : party.name.toLowerCase() === row.name.toLowerCase()))) throw new Error(`Row ${i + 2}: contact already exists. Edit it in the directory.`);
      });
      setRows(parsed);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not read the CSV."); }
  }
  function save() {
    if (!allowed || !rows.length) return;
    for (const row of rows) {
      if (kind === "items") s.createItemMaster({item_name:row.name,business_item_code:row.code||null,category:row.category||"Uncategorised",fabric:row.fabric||null,colour:row.colour||null,hsn_sac:row.hsn||null,default_unit:row.unit||"pcs",sale_rate:Number(row.price)||0});
      else s.createExternalParty({name:row.name,party_type:kind as "customer"|"supplier",phone:row.phone||null,location:row.city||null,gstin:row.gstin||null});
    }
    setMessage(`${rows.length} ${kind === "items" ? "items" : "contacts"} imported`); setRows([]);
  }
  return <div className="tf-stack"><div className="tf-fields"><Field label="Import list" value={kind} options={[{value:"items",label:"Items"},{value:"supplier",label:"Suppliers"},{value:"customer",label:"Customers"}]} onChange={value=>{setKind(String(value));setRows([]);setError("");setMessage("");}}/></div><p className="tf-cap">Export your spreadsheet as CSV. Columns: {kind === "items" ? "Name, Code, Category, Fabric, Colour, HSN, Unit, Price" : "Name, Phone, City, GSTIN"}. Only Name is required. Item imports create catalogue entries; receive stock through a purchase.</p>{allowed?<input aria-label="Choose CSV file" type="file" accept=".csv,text/csv" onChange={event=>{const file=event.target.files?.[0];if(file)void read(file);event.target.value="";}}/>:<Alert title="Your role cannot import this list"/>}{error?<Alert title={error} tone="urgent"/>:null}{message?<Alert title={message}/>:null}{rows.length?<><div className="tf-list">{rows.slice(0,5).map((row,i)=><Row key={i} title={row.name} meta={row.code||row.phone}/>)}</div><Button variant="primary" onClick={save}>Import {rows.length} rows</Button><Button onClick={()=>setRows([])}>Cancel import</Button></>:null}</div>;
}
