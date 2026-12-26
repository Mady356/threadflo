// Start from your own files: the pure step that turns a shop's own sheet into Threadflo's import CSV. Made-up files only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { workspaceFlags } from "../lib/intelligence/ask-switch";
import { prepareMasterCsv } from "../lib/server/master-csv-validation";
import { findHeaderRow, parseChoices, priceText, sourceKindFor, startFromFile, StartFileError, stateCode } from "../lib/server/start-from-files";
import { csvRecords } from "../lib/threadflo/csv";
import { correctionColumns, masterLists, maxCsvBytes, type MasterKind } from "../lib/threadflo/master-csv";
import { START_FROM_FILES_SWITCH, startFromFilesOn } from "../lib/threadflo/start-from-files-switch";

type Cell = string | number | null;
const quoted = (value: Cell) => '"' + String(value ?? "").replaceAll('"', '""') + '"';
const csvText = (rows: Cell[][]) => rows.map(row => row.map(quoted).join(",")).join("\r\n") + "\r\n";
const csv = (rows: Cell[][]) => new TextEncoder().encode(csvText(rows));

/** A small real .xlsx: stored (uncompressed) ZIP with inline strings and number cells. */
function xlsx(sheets: { name: string; rows: Cell[][] }[]) {
  const letter = (index: number) => { let text = ""; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(65 + ((n - 1) % 26)) + text; return text; };
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const files = [
    { name: "xl/workbook.xml", data: `<workbook xmlns:r="r"><sheets>${sheets.map((sheet, i) => `<sheet name="${escape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>` },
    ...sheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: `<worksheet><sheetData>${sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => cell === null || cell === "" ? ""
        : typeof cell === "number" || /^N:/.test(cell) ? `<c r="${letter(c)}${r + 1}"><v>${String(cell).replace(/^N:/, "")}</v></c>`
        : `<c r="${letter(c)}${r + 1}" t="inlineStr"><is><t>${escape(cell)}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`,
    })),
  ];
  const local: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const file of files) {
    const name = Buffer.from(file.name), data = Buffer.from(file.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42);
    local.push(head, name, data); central.push(entry, name);
    at += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, directory, end]));
}

/** The generated CSV as the importer reads it: header, then one object per row. */
function read(text: string) {
  const [header, ...rows] = csvRecords(text);
  return { headers: header.values, rows: rows.map(row => Object.fromEntries(header.values.map((key, i) => [key, row.values[i]]))) };
}
/** Every part must go through the existing importer's own check without a file-level refusal. */
function importerAccepts(kind: MasterKind, result: ReturnType<typeof startFromFile>) {
  assert.ok(result.parts.length > 0, "a CSV was made");
  return result.parts.flatMap(part => {
    assert.ok(Buffer.byteLength(part.csv) <= maxCsvBytes);
    const prepared = prepareMasterCsv(kind, part.csv);
    assert.deepEqual(prepared.headers, [...masterLists[kind].headers, ...correctionColumns]);
    assert.equal(prepared.rows.length, part.rows);
    return prepared.rows;
  });
}
const refused = (work: () => unknown, message: RegExp, status?: number) => assert.throws(work, (error: unknown) => {
  assert.ok(error instanceof StartFileError, String(error));
  assert.match(error.message, message);
  if (status) assert.equal(error.status, status);
  return true;
});

const fixture = JSON.parse(readFileSync("fixtures/agents/merchant-onboarding/snapshot.json", "utf8")) as { files: { fileId: string; headers: string[]; rows: { cells: Cell[] }[] }[] };
const fixtureFile = (id: string, titles: Cell[][] = []) => {
  const file = fixture.files.find(candidate => candidate.fileId === id)!;
  return csv([...titles, file.headers, ...file.rows.map(row => row.cells)]);
};

const shopItems: Cell[][] = [
  ["Kesar Threads (made up)"],
  ["Stock list as on 1 Dec"],
  [],
  ["Sr.", "Item Name", "Item Code", "Shade", "Sz", "MRP (₹)", "Qty in hand", "Fabric", "Owner Mobile"],
  [1, "Cotton Kurta Blue", "9876543210", "Blue", "M", "Rs. 1,450/-", 6, "Cotton", "+91 98765 43210"],
  [2, "Silk Saree Red", "SAR-220", "Red", "", "₹3,200", 2, "Silk", ""],
  [3, "Lehenga Maroon", "00042", "Maroon", "Free", "8500", 1, "", ""],
];

test("the switch is on only for the exact value 1, and the bootstrap says off by default", () => {
  for (const off of [undefined, "", "0", "true", "on", "11"]) assert.equal(startFromFilesOn(off), false, String(off));
  assert.equal(startFromFilesOn("1"), true);
  assert.equal(START_FROM_FILES_SWITCH, "THREADFLO_START_FROM_FILES");
  assert.equal(workspaceFlags({}).startFromFiles, false);
  assert.equal(workspaceFlags({ THREADFLO_START_FROM_FILES: "true" }).startFromFiles, false);
  assert.deepEqual(workspaceFlags({ THREADFLO_START_FROM_FILES: "1" }), { ask: false, startFromFiles: true, shopOrders: false });
  assert.doesNotMatch(readFileSync("lib/threadflo/start-from-files-switch.ts", "utf8"), /process\.env\.NEXT_PUBLIC/);
  assert.match(readFileSync("lib/workspace-bootstrap.tsx", "utf8"), /flags\?: \{[^}]*\bstartFromFiles\?: boolean/);
});

test("the header row is found under title rows, and the person can choose another", () => {
  const result = startFromFile(csv(shopItems), "items");
  assert.equal(result.headerRow, 4);
  assert.equal(result.counts.read, 3);
  assert.deepEqual(result.headerRows.map(row => row.row), [1, 2, 4, 5, 6, 7]);
  assert.equal(result.fields.find(field => field.field === "Name")!.column, 1);
  // Row 1 forced: no known column names there, so nothing can be made and the reason is plain.
  const forced = startFromFile(csv(shopItems), "items", { headerRow: 1 });
  assert.equal(forced.headerRow, 1);
  assert.equal(forced.blocked, "Choose the column that holds the name.");
  assert.deepEqual(forced.parts, []);
  // A header on row 1 stays on row 1; a sheet with no known words falls back to its first full row.
  assert.equal(findHeaderRow("items", new Map([[1, ["Item Name", "MRP"]], [2, ["Kurta", "100"]]])), 1);
  assert.equal(findHeaderRow("items", new Map([[1, ["My list"]], [3, ["Alpha", "Beta"]], [4, ["x", "y"]]])), 3);
  // A title that is also a column name does not win over the row of names, but a sheet with one column still works.
  assert.equal(findHeaderRow("supplier", new Map([[1, ["Supplier"]], [3, ["Firm", "Mobile", "City"]], [4, ["Made-up mill", "9000011111", "Surat"]]])), 3);
  assert.equal(findHeaderRow("supplier", new Map([[1, ["Supplier"]], [2, ["Made-up mill"]]])), 1);
});

test("what the file is decides how the engine reads it", () => {
  assert.equal(sourceKindFor("items", ["Item Name", "MRP"]), "item_list");
  assert.equal(sourceKindFor("items", ["Particulars", "Quantity", "Rate", "Value"]), "tally_stock_items");
  assert.equal(sourceKindFor("items", ["Name of Item", "Closing Balance"]), "tally_stock_items");
  assert.equal(sourceKindFor("supplier", ["Particulars"]), "ledger_list");
  assert.equal(sourceKindFor("customer", ["Party Name"]), "ledger_list");
  assert.equal(startFromFile(csv(shopItems), "items").readAs, "item_list");
});

test("an Excel workbook: the first sheet with rows is used, the person can pick another, number cells stay whole", () => {
  const book = xlsx([
    { name: "Cover", rows: [] },
    { name: "Stock", rows: [["Item Name", "Item Code", "MRP", "Mobile"], ["Cotton Kurta Blue", "N:9.87654321E9", "N:1299.9900000000001", 9876543210]] },
    { name: "Parties", rows: [["Party Name", "Mobile No", "GSTIN/UIN", "State"], ["Mehta Fabrics (made up)", 9876543210, "24AAAFM1234K1ZN", "Gujarat"]] },
  ]);
  const stock = startFromFile(book, "items");
  assert.equal(stock.fileType, "xlsx");
  assert.deepEqual(stock.sheets, [{ index: 0, name: "Cover", rows: 0 }, { index: 1, name: "Stock", rows: 2 }, { index: 2, name: "Parties", rows: 2 }]);
  assert.equal(stock.sheet, 1);
  const item = read(stock.parts[0].csv).rows[0];
  assert.equal(item.Code, "9876543210");
  assert.equal(item.Price, "1299.99");
  const parties = startFromFile(book, "supplier", { sheet: 2 });
  assert.equal(parties.sheet, 2);
  assert.deepEqual(read(parties.parts[0].csv).rows[0], {
    Name: "Mehta Fabrics (made up)", Phone: "9876543210", City: "", GSTIN: "24AAAFM1234K1ZN", State: "24", Notes: "",
    "Original row": "2", "Correction reason": "", "Extra cells": "",
  });
  // An empty or missing sheet choice falls back to the first sheet with rows.
  assert.equal(startFromFile(book, "items", { sheet: 0 }).sheet, 1);
  assert.equal(startFromFile(book, "items", { sheet: 9 }).sheet, 1);
});

test("the person's column choices override the guess; a missing name blocks with a plain reason", () => {
  const guessed = startFromFile(csv(shopItems), "items");
  const colour = guessed.fields.find(field => field.field === "Colour")!;
  assert.deepEqual([colour.column, colour.guess, colour.confidence, colour.chosen], [3, 3, "medium", false]);
  assert.equal(read(guessed.parts[0].csv).rows[0].Colour, "Blue");

  const chosen = startFromFile(csv(shopItems), "items", { columns: { Colour: null, Category: 7, Fabric: null } });
  const field = (name: string) => chosen.fields.find(candidate => candidate.field === name)!;
  assert.deepEqual([field("Colour").column, field("Colour").guess, field("Colour").chosen], [null, 3, true]);
  assert.deepEqual([field("Category").column, field("Category").chosen], [7, true]);
  const first = read(chosen.parts[0].csv).rows[0];
  assert.deepEqual([first.Colour, first.Category, first.Fabric], ["", "Cotton", ""]);

  const blocked = startFromFile(csv(shopItems), "items", { columns: { Name: null } });
  assert.equal(blocked.blocked, "Choose the column that holds the name.");
  assert.deepEqual(blocked.parts, []);
  assert.equal(blocked.fields[0].required, true);
  assert.ok(blocked.fields.slice(1).every(candidate => !candidate.required));
  // No column Threadflo recognises as a name: blocked the same way, and the person can still map it.
  const unknown = csv([["Thing", "Cost"], ["Kurta", "100"]]);
  assert.equal(startFromFile(unknown, "items").blocked, "Choose the column that holds the name.");
  assert.equal(read(startFromFile(unknown, "items", { columns: { Name: 0 } }).parts[0].csv).rows[0].Name, "Kurta");

  refused(() => startFromFile(csv(shopItems), "items", { columns: { Name: 99 } }), /Choose the columns again/);
  refused(() => parseChoices("{"), /Choose the columns again/);
  refused(() => parseChoices(JSON.stringify({ columns: { Name: "1" } })), /Choose the columns again/);
  refused(() => parseChoices(JSON.stringify({ include: [-1] })), /Choose the columns again/);
  refused(() => parseChoices(JSON.stringify({ includeCases: [7] })), /Choose the columns again/);
  refused(() => parseChoices(JSON.stringify({ include: Array.from({ length: 1000 }, (_, i) => 1000 + i) })), /Too many rows are ticked one by one/);
  assert.deepEqual(parseChoices(null), {});
  const chosenAll = { sheet: 1, headerRow: 4, columns: { Name: 2, Code: null }, include: [5], includeCases: ["case-1"] };
  assert.deepEqual(parseChoices(JSON.stringify(chosenAll)), chosenAll);
});

test("low-confidence and doubtful guesses are said in words", () => {
  const list = startFromFile(csv([["Item Name", "Rate"], ["Cotton Kurta Blue", "700"]]), "items");
  const price = list.fields.find(field => field.field === "Price")!;
  assert.deepEqual([price.column, price.confidence, price.note], [1, "low", "Rate may be the cost, not the selling price. Check this."]);
  const parties = startFromFile(csv([["Party Name", "Mobile", "WhatsApp No", "Office phone line"], ["Asha Boutique (made up)", "9876543210", "9876543211", ""]]), "customer");
  const phone = parties.fields.find(field => field.field === "Phone")!;
  assert.deepEqual([phone.column, phone.note, phone.alternatives], [null, "Two columns fit. Choose one.", [1, 2, 3]]);
  const one = startFromFile(csv([["Party Name", "Office phone line"], ["Asha Boutique (made up)", "9876543210"]]), "customer");
  const guessed = one.fields.find(field => field.field === "Phone")!;
  assert.deepEqual([guessed.column, guessed.confidence, guessed.note], [1, "low", "Check this"]);
});

test("values come from the person's rows: a 10-digit code and a phone number arrive as written", () => {
  const items = startFromFile(csv(shopItems), "items");
  const { headers, rows } = read(items.parts[0].csv);
  assert.deepEqual(headers, [...masterLists.items.headers, ...correctionColumns]);
  assert.equal(rows[0].Code, "9876543210"); // the engine would have redacted this as phone-shaped
  assert.equal(rows[2].Code, "00042");
  assert.deepEqual(rows.map(row => row.Price), ["1,450", "3,200", "8500"]);
  assert.deepEqual(rows.map(row => row["Original row"]), ["5", "6", "7"]);
  // The item template has no phone column, so the owner's mobile is nowhere in the CSV.
  assert.doesNotMatch(items.parts[0].csv, /98765 43210/);
  assert.deepEqual(items.notImported, ["“Qty in hand”: quantities are not imported. Stock is counted separately.", "“Sr.” and “Owner Mobile” are not imported."]);

  const parties = csv([
    ["Ledger Name", "Mobile No", "Place", "GSTIN/UIN", "State", "Remarks", "E-mail"],
    ["Mehta Fabrics (made up)", "+91 98765 43210", "Surat", "24aaafm1234k1zn ", "Gujarat", "Pays on the 10th", "accounts@example.invalid"],
    ["Asha Boutique (made up)", "9876543211", "Pune", "", "27-Maharashtra", "", ""],
  ]);
  const suppliers = startFromFile(parties, "supplier");
  const supplierRows = read(suppliers.parts[0].csv);
  assert.deepEqual(supplierRows.headers, [...masterLists.supplier.headers, ...correctionColumns]);
  // The cell is guarded for spreadsheets in the file, and the importer's own reader removes the guard.
  assert.match(suppliers.parts[0].csv, /"'\+91 98765 43210"/);
  const prepared = importerAccepts("supplier", suppliers);
  assert.deepEqual(prepared.map(row => row.issue), ["", ""]);
  assert.deepEqual(prepared.map(row => (row.document as { phone: string }).phone), ["+91 98765 43210", "9876543211"]);
  assert.deepEqual(prepared.map(row => (row.document as { gstin: string }).gstin), ["24AAAFM1234K1ZN", ""]);
  assert.deepEqual(supplierRows.rows.map(row => [row.City, row.State, row.Notes]), [["Surat", "24", "Pays on the 10th"], ["Pune", "27", ""]]);
  assert.doesNotMatch(suppliers.parts[0].csv, /example\.invalid/);
  assert.ok(suppliers.notImported.includes("“E-mail” is not imported."));
});

test("the name column is found under the names shops and Tally use for it", () => {
  const nameFrom = (header: string, kind: MasterKind) => startFromFile(csv([[header, "Remarks"], ["Made-up one", "x"]]), kind).fields[0].column;
  for (const header of ["Particulars", "Customer", "Vendor", "Shop Name", "Name of Party", "Party Name"]) assert.equal(nameFrom(header, "supplier"), 0, header);
  for (const header of ["Particulars", "Style Name", "Design Name", "Description of Goods", "Item"]) assert.equal(nameFrom(header, "items"), 0, header);
  // A real name column still wins over a style column beside it.
  assert.equal(startFromFile(csv([["Style", "Item Name"], ["1023", "Made-up kurta"]]), "items").fields[0].column, 1);
});

test("rows that need a look are left out until the person ticks them in, and the counts add up", () => {
  const file = csv([
    ["Item Name", "Item Code", "MRP", "Stock"],
    ["Cotton Kurta Blue", "KUR-1", "1450", "4"],
    ["Cotton Kurta Navy", "KUR-1", "1450", "2"],
    ["Silk Saree Red", "SAR-2", "3200", "1"],
    ["", "X-9", "10", "1"],
    ["Grand Total", "", "", "8"],
  ]);
  const result = startFromFile(file, "items");
  // Each row is described, so it can be recognised on a phone without the sheet open.
  assert.deepEqual(result.review.map(({ id, ...item }) => item), [{ text: "Same code “KUR-1” in rows 2 and 3. Only one item can have it.", included: false, rows: [
    { row: 2, text: "Cotton Kurta Blue · 1450", included: false }, { row: 3, text: "Cotton Kurta Navy · 1450", included: false },
  ] }]);
  assert.deepEqual(result.counts, { read: 5, ready: 1, correct: 0, leftOut: [{ reason: "No name", rows: 1 }, { reason: "Total line", rows: 1 }, { reason: "Needs a look", rows: 2 }] });
  assert.deepEqual(read(result.parts[0].csv).rows.map(row => row.Name), ["Silk Saree Red"]);
  const sum = (value: typeof result) => value.counts.ready + value.counts.correct + value.counts.leftOut.reduce((total, entry) => total + entry.rows, 0);
  assert.equal(sum(result), result.counts.read);

  const ticked = startFromFile(file, "items", { include: [2, 3] });
  assert.equal(ticked.review[0].included, true);
  assert.deepEqual(read(ticked.parts[0].csv).rows.map(row => row.Name), ["Cotton Kurta Blue", "Cotton Kurta Navy", "Silk Saree Red"]);
  assert.equal(sum(ticked), ticked.counts.read);
  // Nothing is merged: both rows go to the review as written, but the importer will question them, so they are not counted as ready.
  assert.ok(ticked.notes.some(note => /^Rows 2 and 3 will need correcting: /.test(note)));
  assert.deepEqual([ticked.counts.ready, ticked.counts.correct], [1, 2]);
  // One row of a pair ticked is one row included; the case still shows as not fully included.
  const half = startFromFile(file, "items", { include: [2] });
  assert.equal(half.review[0].included, false);
  assert.deepEqual(half.review[0].rows.map(row => row.included), [true, false]);
  assert.deepEqual([half.counts.ready, half.counts.correct], [2, 0]);
  // A whole case can be ticked by its ID, and an ID that is not there any more is ignored.
  const whole = startFromFile(file, "items", { includeCases: [result.review[0].id, "gone"] });
  assert.equal(whole.review[0].included, true);
  assert.deepEqual(whole.parts, ticked.parts);
});

test("what needs a look is listed in the order of the file", () => {
  const repeats: Cell[][] = [["Item Name", "Item Code"]];
  for (let i = 1; i <= 12; i++) repeats.push(["Made-up stole " + i, "ST-" + i], ["Made-up stole " + i + " again", "ST-" + i]);
  const result = startFromFile(csv(repeats), "items");
  assert.deepEqual(result.review.map(item => item.rows[0].row), Array.from({ length: 12 }, (_, i) => 2 + i * 2));
  assert.deepEqual([result.blocked, result.counts.ready], ["No rows are ready to import from this file.", 0]);
});

test("a ledger list: only the list asked for goes in, and party review cases are in plain words", () => {
  const ledgers = fixtureFile("f3-ledgers", [["Kesar Threads (made up)"], ["List of Ledgers"]]);
  const suppliers = startFromFile(ledgers, "supplier");
  assert.equal(suppliers.headerRow, 3);
  const texts = suppliers.review.map(item => item.text);
  assert.ok(texts.some(text => /^Same GSTIN in rows \d+ and \d+\. Only one supplier can have it\.$/.test(text)), texts.join(" | "));
  assert.ok(texts.some(text => /are not suppliers in this file\.$/.test(text)), texts.join(" | "));
  assert.ok(suppliers.review.every(item => !item.included));
  assert.ok(suppliers.notImported.includes("“Under” is not imported. It is read only to tell customers from suppliers."));
  // The fixture's phone-shaped placeholder reaches the supplier CSV once its rows are ticked in.
  const everyRow = suppliers.review.flatMap(item => item.rows.map(row => row.row));
  const all = startFromFile(ledgers, "supplier", { include: everyRow });
  assert.equal(all.counts.ready + all.counts.correct, all.counts.read);
  assert.match(all.parts[0].csv, /"9999900001"/);
  importerAccepts("supplier", all);
  const customers = startFromFile(ledgers, "customer", { include: everyRow });
  assert.ok(customers.review.some(item => /are not customers in this file\.$/.test(item.text)));
  importerAccepts("customer", customers);
});

test("quantities never reach the CSV", () => {
  for (const [header, cell] of [["Qty in hand", "77123"], ["Closing Balance", "77123 pcs"], ["Opening Stock", "77123"]]) {
    const result = startFromFile(csv([["Item Name", "Item Code", header], ["Cotton Kurta Blue", "KUR-1", cell]]), "items");
    assert.equal(result.parts.length, 1);
    assert.doesNotMatch(result.parts[0].csv, /77123/);
    assert.deepEqual(result.notImported, ["“" + header + "”: quantities are not imported. Stock is counted separately."]);
    assert.ok(!(masterLists.items.headers as readonly string[]).some(name => /qty|quantity|stock/i.test(name)));
  }
});

test("the existing importer's check accepts the CSV for items, suppliers and customers", () => {
  // The onboarding fixture's item sheet, under two title rows.
  const items = startFromFile(fixtureFile("f1-items", [["Kesar Threads (made up)"], []]), "items", { include: [3, 4, 5, 6, 7, 8, 9] });
  assert.equal(items.counts.ready, items.counts.read);
  const prepared = importerAccepts("items", items);
  assert.deepEqual(prepared.map(row => row.issue).filter(Boolean), []);
  assert.equal((prepared[0].document as { price: number }).price, 1450);
  // The fixture's supplier column has no article code beside it, so the supplier link is left off and said so.
  assert.ok(items.notImported.some(line => /^Supplier left off \d+ items?: a supplier link needs the supplier and its article code\.$/.test(line)));
  assert.doesNotMatch(items.parts[0].csv, /Mehta Fabrics/);

  // A made-up Tally-style stock summary: title rows, Particulars, quantities, a total line.
  const tally = startFromFile(csv([
    ["Kesar Threads (made up)"], ["Stock Summary"], ["1-Apr-26 to 1-Dec-26"], [],
    ["Particulars", "Under", "Units", "Closing Balance", "Rate", "HSN/SAC"],
    ["Saree Red Zari 220", "Sarees", "pcs", "3 pcs", "3,400.00", "5007"],
    ["Kurta Set Mustard S 512", "Kurta Sets", "pcs", "-1 pcs", "1,850.00", "6204.42"],
    ["Grand Total", "", "", "2 pcs", "", ""],
  ]), "items", { columns: { Price: 4 } });
  assert.deepEqual([tally.readAs, tally.headerRow, tally.counts.ready], ["tally_stock_items", 5, 2]);
  assert.deepEqual(tally.counts.leftOut, [{ reason: "Total line", rows: 1 }]);
  const tallyRows = importerAccepts("items", tally);
  assert.deepEqual(tallyRows.map(row => row.issue), ["", ""]);
  assert.deepEqual(tallyRows.map(row => (row.document as { hsn: string; category: string; unit: string })).map(doc => [doc.hsn, doc.category, doc.unit]), [["5007", "Sarees", "pcs"], ["620442", "Kurta Sets", "pcs"]]);

  const customers = startFromFile(csv([
    ["Customer Name", "Mobile", "Town", "GST No", "State", "Customer type", "Notes"],
    ["Asha Boutique (made up)", "9876543210", "Pune", "27AABCA5678L1Z8", "Maharashtra", "wholesale", "Calls before visiting"],
    ["Riya Example", "98765 43211", "Indore", "", "Madhya Pradesh", "Walk-in", ""],
    ["Meera Example", "", "", "", "Atlantis", "", ""],
  ]), "customer");
  const customerRows = importerAccepts("customer", customers);
  assert.deepEqual(customerRows.map(row => row.issue), ["", "", ""]);
  assert.deepEqual(customerRows.map(row => row.document).map(doc => [(doc as { type: string }).type, (doc as { state: string }).state]), [["Wholesale", "27"], ["Retail", "23"], ["Retail", ""]]);
  assert.ok(customers.notes.includes("State not recognised in 1 row. Left empty."));
  assert.ok(customers.notes.includes("Type was not Retail or Wholesale in 1 row. Left empty."));
});

test("ordering rules: designs before variants only when the file names a parent; suppliers before linked items", () => {
  const plain = startFromFile(csv(shopItems), "items");
  assert.ok(read(plain.parts[0].csv).rows.every(row => row["Parent code"] === ""));
  assert.deepEqual(plain.notes, []);
  const file = csv([
    ["Item Name", "Item Code", "Parent code", "Colour", "Supplier Name", "Supplier article code"],
    ["Kurta 101 Blue", "", "KUR-101", "Blue", "", ""],
    ["Kurta 101", "KUR-101", "", "", "Mehta Fabrics (made up)", "MF-77"],
    ["Kurta 102", "KUR-102", "", "", "Mehta Fabrics (made up)", ""],
  ]);
  const result = startFromFile(file, "items");
  const rows = read(result.parts[0].csv).rows;
  assert.deepEqual(rows.map(row => [row.Name, row["Parent code"], row["Supplier name"], row["Supplier article code"]]), [
    ["Kurta 101", "", "Mehta Fabrics (made up)", "MF-77"], ["Kurta 102", "", "", ""],
  ]);
  // The importer checks a whole part against what is already saved, so a colour or size waits for the part after its design.
  assert.deepEqual(result.parts.map(part => [part.name, part.rows]), [["threadflo-items-from-your-file-part-1-of-2.csv", 2], ["threadflo-items-from-your-file-part-2-of-2.csv", 1]]);
  assert.deepEqual(read(result.parts[1].csv).rows.map(row => [row.Name, row["Parent code"], row["Original row"]]), [["Kurta 101 Blue", "KUR-101", "2"]]);
  assert.deepEqual(result.notes, [
    "Import suppliers first: 1 item names a supplier.",
    "This file goes in as 2 parts, designs first and then their colours and sizes. Confirm each part before the next.",
  ]);
  const onlyVariants = startFromFile(csv([["Item Name", "Parent code", "Size"], ["Kurta 101 M", "KUR-101", "M"]]), "items");
  assert.deepEqual([onlyVariants.parts.length, onlyVariants.notes], [1, ["Every row is a colour or size. Their designs must be saved first."]]);
  assert.ok(result.notImported.includes("Supplier left off 1 item: a supplier link needs the supplier and its article code."));
  assert.deepEqual(importerAccepts("items", result).map(row => row.issue), ["", "", ""]);
  // Unmapping the parent column sends every row in as a stand-alone item.
  const alone = startFromFile(file, "items", { columns: { "Parent code": null } });
  assert.ok(read(alone.parts[0].csv).rows.every(row => row["Parent code"] === ""));
});

test("long files are split into parts of 500 rows, in order, and each part passes the importer's check", () => {
  const rows: Cell[][] = [["Item Name", "Item Code"]];
  for (let i = 1; i <= 1201; i++) rows.push(["Made-up item " + i + " zz" + i, "C-" + String(i).padStart(5, "0")]);
  const result = startFromFile(csv(rows), "items");
  assert.deepEqual(result.review, []);
  assert.deepEqual(result.parts.map(part => [part.name, part.rows]), [
    ["threadflo-items-from-your-file-part-1-of-3.csv", 500], ["threadflo-items-from-your-file-part-2-of-3.csv", 500], ["threadflo-items-from-your-file-part-3-of-3.csv", 201],
  ]);
  assert.equal(result.counts.ready, 1201);
  assert.ok(result.notes.includes("This file goes in as 3 parts of up to 500 rows. Confirm each part before the next."));
  assert.equal(importerAccepts("items", result).length, 1201);
  assert.equal(read(result.parts[1].csv).rows[0].Code, "C-00501");
  assert.equal(result.preview.rows.length, 10);
  assert.equal(startFromFile(csv(shopItems), "items").parts[0].name, "threadflo-items-from-your-file.csv");
});

test("size and type limits: over 2 MB, over 5,000 rows, and anything that is not a spreadsheet are refused plainly", () => {
  refused(() => startFromFile(new Uint8Array(maxCsvBytes + 1).fill(65), "items"), /^Choose a file up to 2 MB\.$/, 413);
  refused(() => startFromFile(new Uint8Array(0), "items"), /^This file is empty\.$/);
  refused(() => startFromFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "items"), /old Excel file \(\.xls\)/, 415);
  refused(() => startFromFile(new TextEncoder().encode("%PDF-1.7\nmade up"), "items"), /^Choose an Excel \(\.xlsx\) or CSV file\.$/, 415);
  refused(() => startFromFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), "items"), /^Choose an Excel \(\.xlsx\) or CSV file\.$/, 415);
  refused(() => startFromFile(new TextEncoder().encode("PK\u0003\u0004 not a workbook"), "items"), /could not be opened/, 422);
  const long: Cell[][] = [["Item Name"]];
  for (let i = 0; i < 5001; i++) long.push(["i" + i]);
  refused(() => startFromFile(csv(long), "items"), /more than 5,000 rows/, 413);
  // A small workbook can unpack to more text than an answer may carry.
  const wordy: Cell[][] = [["Item Name", "Fabric"]];
  for (let i = 0; i < 4900; i++) wordy.push(["Made-up item " + i, "y".repeat(350)]);
  refused(() => startFromFile(csv(wordy), "items", { columns: { Category: 1, Notes: 1 } }), /too much text to import at once/, 413);
  // A CSV saved by Excel on Windows in its own code page is still read.
  const windows = new Uint8Array([...new TextEncoder().encode("Item Name,MRP\r\nKurta "), 0xe9, ...new TextEncoder().encode(",100\r\n")]);
  assert.equal(read(startFromFile(windows, "items").parts[0].csv).rows[0].Name, "Kurta é");
  // A cell too large for any import file is left out and counted.
  const big = startFromFile(csv([["Item Name", "Item Code"], ["Kurta", "K-1"], ["x".repeat(1_100_000), "K-2"]]), "items", { columns: { Fabric: 0, Category: 0 } });
  assert.deepEqual(big.counts, { read: 2, ready: 1, correct: 0, leftOut: [{ reason: "Too long to import", rows: 1 }] });
});

test("small conversions the importer needs", () => {
  assert.deepEqual(["Rs. 1,450/-", "₹ 3,200.00", "INR 12,34,567.5", "1299.9900000000001", "N/A", "-5"].map(priceText), ["1,450", "3,200.00", "12,34,567.5", "1299.99", "N/A", "-5"]);
  assert.deepEqual(["27", "7", "Maharashtra", "27-Maharashtra", "Tamil Nadu (33)", "jammu & kashmir", "Orissa", "400001", "Atlantis", ""].map(stateCode), ["27", "07", "27", "27", "33", "01", "21", "", "", ""]);
});

test("a design number is the code when most rows have their own, and is left to the person when rows share one", () => {
  const sheet = (numbers: string[], extra: Cell[] = []) => csv([["Item Name", "Design No", "Colour", ...extra], ...numbers.map((value, i) => ["Made-up item " + (i + 1), value, "Shade " + i, ...extra.map(() => "K-" + i)])]);
  const code = (result: ReturnType<typeof startFromFile>) => { const field = result.fields.find(candidate => candidate.field === "Code")!; return [field.column, field.confidence, field.note]; };
  const own = startFromFile(sheet(["D-1", "D-2", "D-3", "", "D-4", "d-4"]), "items");
  assert.deepEqual(code(own), [1, "low", "Your design number is used as the code. Check this."]);
  assert.deepEqual(own.review.map(item => item.rows.map(row => row.row)), [[6, 7]]);
  // The person can leave the code empty instead.
  assert.deepEqual(code(startFromFile(sheet(["D-1", "D-2", "D-3"]), "items", { columns: { Code: null } })), [null, "low", null]);

  // One design number over several colours or sizes: using it would hold those rows back.
  const shared = startFromFile(sheet(["D-1", "D-1", "D-1", "D-2"]), "items");
  assert.deepEqual(code(shared), [null, null, "Several rows share a design number, so it is not used as the code."]);
  assert.deepEqual([shared.counts.ready, shared.fields.find(field => field.field === "Code")!.alternatives], [4, [1]]);
  assert.deepEqual(code(startFromFile(sheet(["D-1", "D-1", "D-1", "D-2"]), "items", { columns: { Code: 1 } })), [1, null, null]);

  // A real code column wins, and an empty design column changes nothing.
  assert.deepEqual(code(startFromFile(sheet(["D-1", "D-2"], ["Item Code"]), "items")), [3, "medium", null]);
  assert.deepEqual(code(startFromFile(sheet(["", ""]), "items")), [null, null, null]);
});

test("a Tally stock summary: the second line of names is read, and its rate is never taken as the selling price", () => {
  const summary = (columns: Cell[][], ...rows: Cell[][]) => csv([["Kesar Threads (made up)"], ["Stock Summary"], ...columns, ...rows]);
  const tally = startFromFile(summary([["Particulars", "Closing Balance", "", ""], ["", "Quantity", "Rate", "Value"]],
    ["Bandhani saree", "14 pcs", "1250.00", "17500.00"], ["Leheriya dupatta", "32 pcs", "410.50", "13136.00"], ["Grand Total", "", "", "30636.00"]), "items");
  assert.deepEqual([tally.headerRow, tally.readAs, tally.counts], [3, "tally_stock_items", { read: 3, ready: 2, correct: 0, leftOut: [{ reason: "Total line", rows: 1 }] }]);
  assert.deepEqual(tally.columns.map(column => column.label), ["A: Particulars", "B: Closing Balance Quantity", "C: Rate", "D: Value"]);
  const price = tally.fields.find(field => field.field === "Price")!;
  assert.deepEqual([price.column, price.guess, price.note, price.alternatives], [null, null, "Rate here is usually the cost. Choose it only if you sell at it.", [2]]);
  assert.doesNotMatch(tally.parts[0].csv, /1250|410|14 pcs|17500/);
  assert.deepEqual(tally.notImported, ["“Closing Balance Quantity”: quantities are not imported. Stock is counted separately.", "“Rate” and “Value” are not imported."]);
  assert.equal(read(startFromFile(csv([["Particulars", "Rate"], ["Bandhani saree", "1250"]]), "items", { columns: { Price: 1 } }).parts[0].csv).rows[0].Price, "1250");

  // Opening and closing side by side: several quantities and several rates, none of them imported or guessed.
  const wide = startFromFile(summary([["Particulars", "Opening Balance", "", "Closing Balance", ""], ["", "Quantity", "Rate", "Quantity", "Rate"]], ["Bandhani saree", "3 pcs", "1200", "14 pcs", "1250"]), "items");
  assert.deepEqual(wide.fields.find(field => field.field === "Price")!.note, price.note);
  assert.deepEqual(wide.notImported[0], "“Opening Balance Quantity” and “Closing Balance Quantity”: quantities are not imported. Stock is counted separately.");
  assert.equal(wide.counts.ready, 1);

  // Only a row with no name can be a second line of names. A first item with words alone stays an item.
  const words = startFromFile(csv([["Item Name", "Fabric", ""], ["Old saree", "Silk", "torn"], ["Kurta", "Cotton", ""]]), "items");
  assert.deepEqual([words.counts.read, words.columns[2].label], [2, "Column C"]);
});

test("rows the importer will question are counted apart, and a file with nothing it accepts is not sent to the review", () => {
  const phones = csv([["Name", "Mobile"], ["Asha Example", "9876543210"], ["Ravi Example", "14012345"]]);
  const some = startFromFile(phones, "customer");
  assert.deepEqual([some.counts, some.blocked], [{ read: 2, ready: 1, correct: 1, leftOut: [] }, null]);
  assert.deepEqual(some.notes, ["Row 3 will need correcting: Enter a valid 10-digit mobile number or leave it blank."]);
  // The wrong column chosen for the price: every row is questioned, and the reason is on screen.
  const none = startFromFile(csv([["Item Name", "Fabric"], ["Kurta", "Cotton"], ["Saree", "Silk"]]), "items", { columns: { Price: 1 } });
  assert.deepEqual([none.blocked, none.parts, none.counts.ready, none.counts.correct], ["No rows are ready to import from this file.", [], 0, 2]);
  assert.match(none.notes[0], /^Rows 2 and 3 will need correcting: Enter a non-negative INR price/);
  for (const label of ["Total", "GRAND TOTAL", "Sub Total", "Total Qty", "Total :"]) {
    assert.deepEqual(startFromFile(csv([["Item Name", "MRP"], ["Kurta", "100"], [label, "100"]]), "items").counts.leftOut, [{ reason: "Total line", rows: 1 }], label);
  }
  assert.equal(startFromFile(csv([["Item Name", "MRP"], ["Total look lehenga set", "100"]]), "items").counts.ready, 1);
});

test("the review can use the row numbers of the person's own file, and only when asked and only when they are sound", () => {
  const result = startFromFile(csv(shopItems), "items");
  const numbers = (text: string, own?: boolean) => prepareMasterCsv("items", text, own).rows.map(row => row.number);
  assert.deepEqual(numbers(result.parts[0].csv, true), [5, 6, 7]);
  assert.deepEqual(numbers(result.parts[0].csv), [2, 3, 4]);
  const made = (rows: Cell[]) => csvText([["Name", ...correctionColumns], ...rows.map((row, i) => ["Item " + i, row, "", ""])]);
  assert.deepEqual(numbers(made([40, 12]), true), [40, 12]);
  // Repeated, missing, header-row or made-up numbers: the CSV's own lines are used, as for any other import.
  for (const rows of [[4, 4], ["", 5], [1, 5], ["5a", 6], [2.5, 6], [2_000_000, 6]] as Cell[][]) assert.deepEqual(numbers(made(rows), true), [2, 3], JSON.stringify(rows));
  assert.deepEqual(numbers(csvText([["Name"], ["Item"]]), true), [2]);
  const route = readFileSync("lib/server/master-csv.ts", "utf8");
  assert.match(route, /prepareMasterCsv\(kind, text, params\.get\("rows"\) === "original"\)/);
});

test("the step keeps to its limits: no database, no network, no logging, nothing stored", () => {
  const source = readFileSync("lib/server/start-from-files.ts", "utf8");
  assert.doesNotMatch(source, /supabase|createSupabase|\.rpc\(|fetch\(|console\.|writeFile|localStorage/);
  // Only the parser is taken from the research module.
  assert.deepEqual([...source.matchAll(/from "@\/lib\/research\/([^"]+)"/g)].map(match => match[1]), ["files/tabular"]);
});
