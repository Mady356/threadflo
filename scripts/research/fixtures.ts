// SYNTHETIC file fixtures for the research acceptance tests. Built in memory; nothing real.
import { crc32, deflateRawSync } from "node:zlib";

export function makeZip(files: Array<{ name: string; data: Buffer | string; store?: boolean }>) {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data);
    const body = f.store ? raw : deflateRawSync(raw);
    const name = Buffer.from(f.name);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(f.store ? 0 : 8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(f.store ? 0 : 8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** A two-sheet workbook with shared strings, inline strings, a formula with cached value, a big integer, leading zeros and a macro part. */
export function syntheticXlsx(opts: { macro?: boolean } = {}) {
  const ct = `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`;
  const wb = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Stock (SYNTHETIC)" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>`;
  const rels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`;
  const sst = `<?xml version="1.0"?><sst><si><t>SKU</t></si><si><t>Qty</t></si><si><t>SKU</t></si><si><t>Rate</t></si><si><t>00123</t></si><si><r><t>SYN-</t></r><r><t>0001</t></r></si></sst>`;
  const sheet1 = `<?xml version="1.0"?><worksheet><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>5</v></c><c r="C2" t="s"><v>5</v></c><c r="D2"><f>B2*399.9</f><v>1999.5</v></c></row>
<row r="3"><c r="A3" t="inlineStr"><is><t>=cmd|' /C calc'!A0</t></is></c><c r="B3"><v>12345678901234567890</v></c><c r="D3" t="e"><v>#DIV/0!</v></c></row>
<row r="5"><c r="A5" t="b"><v>1</v></c><c r="B5"><v>46023</v></c></row>
</sheetData></worksheet>`;
  const sheet2 = `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>note</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>synthetic fixture only</t></is></c></row></sheetData></worksheet>`;
  return makeZip([
    { name: "[Content_Types].xml", data: ct }, { name: "xl/workbook.xml", data: wb }, { name: "xl/_rels/workbook.xml.rels", data: rels },
    { name: "xl/sharedStrings.xml", data: sst }, { name: "xl/worksheets/sheet1.xml", data: sheet1 }, { name: "xl/worksheets/sheet2.xml", data: sheet2 },
    ...(opts.macro ? [{ name: "xl/vbaProject.bin", data: "SYNTHETIC-NOT-A-REAL-MACRO" }] : []),
  ]);
}

/** Workbook whose sheet inflates far beyond its compressed size. */
export const zipBomb = () => makeZip([{ name: "xl/workbook.xml", data: "<workbook/>" }, { name: "xl/worksheets/sheet1.xml", data: Buffer.alloc(30 * 1024 * 1024, 0x20) }]);

export const syntheticCsv = [
  "voucher_no,party,amount,party,note",
  "000123,Synthetic Party 1,1250.50,dup-col-value,",
  '000124,"Synthetic, Party 2",99.90,x,"multi',
  'line note"',
  '000125,Synthetic Party 3,=HYPERLINK("http://example.test"),y,  padded  ',
  "",
  '000126,Bad"Quote,12345678901234567890,z,last',
].join("\r\n");

export const syntheticJson = `[{"id": 9007199254740993, "amount": 10.50, "code": "007", "nested": {"tags": ["a", "b"], "nothing": null}}, {"id": 2, "amount": 1e3}]`;
