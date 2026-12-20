import gazetteer from "../india-places.json";

/**
 * PIN-code and place-label checks for address quality.
 *
 * - State and city labels resolve through the GeoNames gazetteer in `india-places.json`
 *   (exact alias match only; an ambiguous city name resolves to nothing).
 * - A PIN resolves only to the plausible states of its first two digits (India Post
 *   postal circles). The table is deliberately permissive where circles span states,
 *   so a mismatch means "the PIN cannot belong to that state", not "probably wrong".
 * - There is no PIN-to-city directory in the repository, so PIN-to-city checks go
 *   through the city's state. Nothing here geocodes a street address.
 */

type Row = (typeof gazetteer.places)[number];

const norm = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const stripPrefix = (name: string) =>
  name.replace(
    /^(state of|union territory of|national capital territory of)\s+/i,
    "",
  );

const stateIndex = new Map<string, string>();
const cityIndex = new Map<string, Set<string>>();
for (const row of gazetteer.places as Row[]) {
  if (row.level === "state") {
    for (const label of [row.name, stripPrefix(row.name), ...row.aliases]) {
      const key = norm(stripPrefix(label));
      if (key) stateIndex.set(key, row.state);
    }
  } else {
    for (const label of [row.name, ...row.aliases]) {
      const key = norm(label);
      if (!key) continue;
      const states = cityIndex.get(key) ?? new Set<string>();
      states.add(row.state);
      cityIndex.set(key, states);
    }
  }
}
// Common spellings and abbreviations staff type that GeoNames does not list.
const STATE_ALIASES: Record<string, string> = {
  delhi: "07",
  "new delhi": "07",
  nct: "07",
  orissa: "21",
  pondicherry: "22",
  "j and k": "12",
  "jammu kashmir": "12",
  "jammu and kashmir": "12",
  up: "36",
  mp: "35",
  tn: "25",
  ap: "02",
  wb: "28",
  uk: "39",
  uttaranchal: "39",
  "dadra and nagar haveli": "52",
  "daman and diu": "52",
  chattisgarh: "37",
  telengana: "40",
  karnatka: "19",
  maharastra: "16",
  gujrat: "09",
  rajsthan: "24",
  "andaman and nicobar": "01",
};
for (const [label, code] of Object.entries(STATE_ALIASES))
  if (!stateIndex.has(label)) stateIndex.set(label, code);

/** GeoNames admin1 codes per two-digit PIN prefix. Permissive where postal circles span states. */
const PIN_PREFIX_STATES: Record<string, string[]> = {
  "11": ["07"],
  "12": ["10"],
  "13": ["10", "23", "05"],
  "14": ["23"],
  "15": ["23"],
  "16": ["23", "05", "10"],
  "17": ["11"],
  "18": ["12"],
  "19": ["12", "41"],
  "20": ["36"],
  "21": ["36"],
  "22": ["36"],
  "23": ["36"],
  "24": ["36", "39"],
  "25": ["36", "39"],
  "26": ["36", "39"],
  "27": ["36"],
  "28": ["36"],
  "30": ["24"],
  "31": ["24"],
  "32": ["24"],
  "33": ["24"],
  "34": ["24"],
  "36": ["09"],
  "37": ["09"],
  "38": ["09"],
  "39": ["09", "52"],
  "40": ["16", "33"],
  "41": ["16"],
  "42": ["16"],
  "43": ["16"],
  "44": ["16"],
  "45": ["35"],
  "46": ["35"],
  "47": ["35"],
  "48": ["35"],
  "49": ["37"],
  "50": ["40", "02"],
  "51": ["02", "40"],
  "52": ["02", "40"],
  "53": ["02", "40", "22"],
  "56": ["19"],
  "57": ["19"],
  "58": ["19"],
  "59": ["19"],
  "60": ["25", "22"],
  "61": ["25"],
  "62": ["25"],
  "63": ["25"],
  "64": ["25"],
  "67": ["13", "22"],
  "68": ["13", "14"],
  "69": ["13"],
  "70": ["28"],
  "71": ["28"],
  "72": ["28"],
  "73": ["28", "29"],
  "74": ["28", "01"],
  "75": ["21"],
  "76": ["21"],
  "77": ["21"],
  "78": ["03"],
  "79": ["30", "17", "18", "31", "20", "26", "03"],
  "80": ["34", "38"],
  "81": ["34", "38"],
  "82": ["34", "38"],
  "83": ["34", "38"],
  "84": ["34"],
  "85": ["34", "38"],
};

export const validPin = (pin: string) => /^[1-9]\d{5}$/.test(pin);

/** Plausible state codes for a PIN, or null when the PIN is invalid or its prefix is not in the table. */
export function pinStates(pin: string): string[] | null {
  if (!validPin(pin)) return null;
  return PIN_PREFIX_STATES[pin.slice(0, 2)] ?? null;
}

export function stateCode(label: string | null | undefined): string | null {
  if (!label) return null;
  return stateIndex.get(norm(stripPrefix(label))) ?? null;
}

/** State code of an unambiguous city label; null when unknown or shared by several states. */
export function cityState(label: string | null | undefined): string | null {
  if (!label) return null;
  const states = cityIndex.get(norm(label));
  return states && states.size === 1 ? [...states][0] : null;
}
