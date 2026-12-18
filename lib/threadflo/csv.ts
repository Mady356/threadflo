/** Retain source cells and the physical line where each CSV record starts. */
export function csvRecords(text: string, maxRows = Infinity) {
  const rows: { line: number; values: string[] }[] = [];
  const input = text.replace(/^\uFEFF/, "");
  let values: string[] = [], cell = "", state: "plain" | "quoted" | "closed" = "plain";
  let line = 1, start = 1;
  function finish() {
    values.push(cell);
    if (values.some(value => value.trim())) rows.push({ line: start, values });
    if (rows.length > maxRows + 1) throw new Error("Import up to " + maxRows + " rows at a time.");
    values = [];
    cell = "";
    state = "plain";
  }
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (state === "quoted" && input[i + 1] === '"') { cell += '"'; i++; }
      else if (state === "quoted") state = "closed";
      else if (state === "plain" && !cell) state = "quoted";
      else throw new Error("Unexpected quote on line " + line + ".");
    } else if (char === "\r" || char === "\n") {
      let newline = char;
      if (char === "\r" && input[i + 1] === "\n") { newline += "\n"; i++; }
      if (state === "quoted") cell += newline;
      else { finish(); start = line + 1; }
      line++;
    } else if (char === "," && state !== "quoted") {
      values.push(cell); cell = ""; state = "plain";
    } else {
      if (state === "closed") throw new Error("Expected a separator on line " + line + ".");
      cell += char;
    }
  }
  if (state === "quoted") throw new Error("A quoted CSV field is not closed.");
  finish();
  return rows;
}

export function parseCsv(text: string): Record<string, string>[] {
  const [header, ...rows] = csvRecords(text);
  const headers = header?.values.map(value => value.trim().toLowerCase()) || [];
  if (!headers.length || headers.some(value => !value) || new Set(headers).size !== headers.length) {
    throw new Error("CSV needs unique, non-empty column headers.");
  }
  return rows.map(({ line, values }) => {
    if (values.length !== headers.length) throw new Error("Row " + line + " has " + values.length + " values; expected " + headers.length + ".");
    return Object.fromEntries(headers.map((key, i) => [key, values[i].trim()]));
  });
}

const formula = /^[\s\u0000-\u001f\u007f]*[=+@-]|^[\t\r\n]/u;

export function readCorrectionCell(value: string) {
  return value.startsWith("'") && formula.test(value.replace(/^'+/, "")) ? value.slice(1) : value;
}

/** Quote each cell and protect spreadsheet text fields from formula evaluation. */
export function writeCsv(rows: Iterable<readonly unknown[]>) {
  const escapeCell = (value: unknown) => {
    let text = String(value ?? "");
    if (typeof value === "string" && formula.test(text.replace(/^'+/, ""))) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + Array.from(rows, row => row.map(escapeCell).join(",")).join("\r\n") + "\r\n";
}
