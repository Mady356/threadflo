// Builds SQLite files and ZIPs for tests and for the sample, with SQLite itself. No real shop's data is ever used here.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";

export function sqliteFile(build: (db: DatabaseSync) => void): Buffer {
  const dir = mkdtempSync(join(tmpdir(), "vyapar-")), path = join(dir, "1.vyp");
  try { const db = new DatabaseSync(path); build(db); db.close(); return readFileSync(path); } finally { rmSync(dir, { recursive: true, force: true }); }
}
export function zip(files: { name: string; bytes: Uint8Array; store?: boolean; locked?: boolean; lie?: number }[]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = []; let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), packed = f.store ? Buffer.from(f.bytes) : deflateRawSync(f.bytes), h = Buffer.alloc(30), d = Buffer.alloc(46), full = f.lie ?? f.bytes.length;
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(f.store ? 0 : 8, 8); h.writeUInt32LE(crc32(f.bytes), 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(full, 22); h.writeUInt16LE(name.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(20, 4); d.writeUInt16LE(20, 6); d.writeUInt16LE(f.locked ? 1 : 0, 8); d.writeUInt16LE(f.store ? 0 : 8, 10); d.writeUInt32LE(crc32(f.bytes), 16); d.writeUInt32LE(packed.length, 20); d.writeUInt32LE(full, 24); d.writeUInt16LE(name.length, 28); d.writeUInt32LE(at, 42);
    parts.push(h, name, packed); list.push(d, name); at += 30 + name.length + packed.length;
  }
  const size = list.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}

/** A made-up shop in the layout docs/integrations/vyapar-import.md describes. Every name, number and price is invented. */
export function madeUpShop(db: DatabaseSync) {
  db.exec(`create table kb_firms(firm_id integer primary key autoincrement, firm_name varchar(256) default '', firm_gstin_number varchar(32) default '');
    create table kb_item_categories(item_category_id integer primary key autoincrement, item_category_name varchar(1024) unique);
    create table kb_item_units(unit_id integer primary key autoincrement, unit_name varchar(50) unique, unit_short_name varchar(10) unique);
    create table kb_tax_code(tax_code_id integer primary key autoincrement, tax_code_name varchar(32), tax_rate double, tax_code_type integer default 0);
    create table kb_items(item_id integer primary key autoincrement, item_name varchar(256), item_sale_unit_price double, item_purchase_unit_price double, item_stock_quantity double default 0, item_type integer default 1, category_id integer default 1, item_code varchar(32) default '', base_unit_id integer default null, item_hsn_sac_code varchar(32) default '', item_tax_id integer default null, item_tax_type integer default 2, item_description varchar(256) default '');
    create table kb_names(name_id integer primary key autoincrement, full_name varchar(50), phone_number varchar(11), email varchar(50), amount double default 0, address varchar(2000), name_type integer default 1, name_gstin_number varchar(15) default '', name_state varchar(32) default '');
    create table kb_transactions(txn_id integer primary key autoincrement, txn_name_id integer, txn_cash_amount double, txn_balance_amount double, txn_type integer, txn_date datetime, foreign key(txn_name_id) references kb_names(name_id));
    insert into kb_firms(firm_name) values('Made Up Sarees');
    insert into kb_item_categories(item_category_name) values('General'),('Saree'),('Kurti'),('Dupatta');
    insert into kb_item_units(unit_name,unit_short_name) values('PIECES','Pcs'),('METERS','Mtr'),('NUMBERS','Nos'),('SETS','Set');
    insert into kb_tax_code(tax_code_name,tax_rate) values('GST@0%',0),('GST@5%',5),('GST@18%',18);`);
  const item = db.prepare("insert into kb_items(item_name,item_sale_unit_price,item_purchase_unit_price,item_stock_quantity,item_type,category_id,item_code,base_unit_id,item_hsn_sac_code,item_tax_id,item_tax_type) values(?,?,?,?,?,?,?,?,?,?,?)");
  for (const row of [
    ["Maroon silk saree", 4500, 3100, 6, 1, 2, "SR-101", 1, "500720", 2, 2], ["Green cotton saree", 1250, 800, 14, 1, 2, "SR-102", 3, "520852", 2, 2], ["Ivory \"party\" kurti, long", 1899.5, 1200, 9, 1, 3, "KR-201", 1, "6204", 2, 2],
    ["Blue organza dupatta", 799, 450, 0, 1, 4, "DP-301", 1, "62", null, 2], ["=Bandhani suit set", 3200, 2100, 3, 1, 1, "", 4, "", 3, 1], ["Lining cloth", 85, 60, 120.5, 1, 1, "", 2, "5208", 2, 1], ["Sample swatch", 0, 0, 2, 1, 1, "", 1, "", null, 2],
    ["Fall and pico", 60, 0, 0, 3, 1, "", 1, "998821", 2, 2], ["Shop rent", 0, 0, 0, 2, 1, "", null, "", null, 2],
  ] as const) item.run(...row);
  db.exec("alter table kb_items add column item_is_active integer default 1; update kb_items set item_is_active=0 where item_name='Sample swatch'");
  const person = db.prepare("insert into kb_names(full_name,phone_number,amount,address,name_type,name_gstin_number,name_state) values(?,?,?,?,?,?,?)");
  for (const row of [
    ["Anita Made-up", "9800000001", 1500, "Shop 4, Example Market, Kolkata", 1, "", "West Bengal"], ["Sunita Made-up", "+91 98000 00002", 0, "", 1, "", ""], ["Example Weavers", "033-40000003", -8200, "Example Lane, Varanasi", 1, "09AAACE1234F1ZT", "Uttar Pradesh"],
    ["Both Ways Boutique", "9800000004", 250, "Example Road", 1, "19AAACB1234F1ZX", ""], ["No Deals Yet", "12345", 0, "", 1, "19BADGSTIN", "Odisha"], ["Cash Sale", "", 0, "", 1, "", ""], ["Rent", "", 0, "", 2, "", ""],
  ] as const) person.run(...row);
  const deal = db.prepare("insert into kb_transactions(txn_name_id,txn_cash_amount,txn_balance_amount,txn_type,txn_date) values(?,?,?,?,'2026-10-02')");
  for (const row of [[1, 3000, 1500, 1], [2, 1250, 0, 1], [6, 799, 0, 1], [3, 0, 8200, 2], [4, 500, 250, 1], [4, 900, 0, 2], [2, 100, 0, 3], [7, 9000, 0, 7]] as const) deal.run(...row);
}
