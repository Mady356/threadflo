/** In-process shopkeeper work used by the regression guard. Synthetic caps only. */

export function catalogue(count = 2000) {
  return Array.from({ length: count }, (_, index) => ({
    id: `cap-${index}`,
    sku: `CAP-${String(index).padStart(4, "0")}`,
    name: `Cap ${index}`,
    colour: ["navy", "olive", "black"][index % 3],
    price: 100 + (index % 5) * 10,
    qty: index % 7,
    barcode: `890${String(1000000 + index)}`,
  }));
}

export function stockTotal(rows) {
  return rows.reduce((sum, row) => sum + row.qty, 0);
}

export function search(rows, query) {
  const needle = query.toLowerCase();
  return rows.filter(row => row.name.toLowerCase().includes(needle) || row.sku.toLowerCase().includes(needle) || row.colour.includes(needle));
}

export function barcode(rows, code) {
  return rows.find(row => row.barcode === code) ?? null;
}

export function addToSale(draft, product, qty) {
  const lines = draft.lines.filter(line => line.id !== product.id);
  lines.push({ id: product.id, sku: product.sku, qty, price: product.price });
  return { ...draft, lines };
}

export function purchaseEntry(draft, line) {
  return { ...draft, lines: [...draft.lines, line] };
}

export function productionMove(stock, sku, qty, kind) {
  const next = stock.map(row => row.sku === sku ? { ...row, qty: row.qty + (kind === "receipt" ? qty : -qty) } : row);
  if (next.some(row => row.qty < 0)) throw new Error("stock_negative");
  return next;
}

export function customerLookup(people, name) {
  const needle = name.toLowerCase();
  return people.filter(person => person.name.toLowerCase().includes(needle));
}

export function imageDescriptors(rows) {
  return rows.slice(0, 50).map(row => ({ id: row.id, bytes: 128, src: `/synthetic/${row.id}.webp` }));
}

export function reopenDraft(draft) {
  return JSON.parse(JSON.stringify(draft));
}

let built = null;
export function coldCatalogue() {
  built = catalogue(2000);
  return built;
}
export function warmCatalogue() {
  if (!built) built = catalogue(2000);
  return built;
}
export function modules() {
  return ["purchase", "sales", "production", "inventory", "item-master"];
}
