/**
 * Crosswalk from the district names in the India Post PIN directory (current
 * labels) to Census 2011 districts. Every match records how it was made and
 * how far it can be trusted, because district boundaries and names changed
 * after 2011 (Telangana in 2014, many new districts since).
 */
import { normalizePlace } from "./india-pin";
import { censusDistrictsByName, type CensusDistrict, type CensusImport } from "./census2011";

export type JoinMethod =
  | "exact_name"       // same name in the matching 2011 state
  | "renamed"          // known rename, same area
  | "parent_district"  // district created after 2011; 2011 figures cover a larger parent area
  | "compact_name"     // spelling differs only in spaces/punctuation
  | "unmatched";

export type JoinConfidence = "high" | "medium" | "low" | "none";

export type DistrictJoin = {
  from: { district: string; state: string };
  to: CensusDistrict | null;
  method: JoinMethod;
  confidence: JoinConfidence;
  notes: string[];
};

/** Current state → state name(s) as recorded in 2011. */
const STATE_TO_2011: Record<string, string[]> = {
  TELANGANA: ["ANDHRA PRADESH"],
  LADAKH: ["JAMMU AND KASHMIR"],
  "DADRA AND NAGAR HAVELI AND DAMAN AND DIU": ["DADRA AND NAGAR HAVELI", "DAMAN AND DIU"],
};

/** Renamed districts, same area: "STATE|CURRENT" → 2011 name. */
const RENAMED: Record<string, string> = {
  "PUNJAB|S A S NAGAR": "SAHIBZADA AJIT SINGH NAGAR", "PUNJAB|FIROZEPUR": "FIROZPUR", "PUNJAB|SRI MUKTSAR SAHIB": "MUKTSAR",
  "JAMMU AND KASHMIR|POONCH": "PUNCH", "JAMMU AND KASHMIR|BUDGAM": "BADGAM", "JAMMU AND KASHMIR|BANDIPORA": "BANDIPORE",
  "UTTAR PRADESH|HATHRAS": "MAHAMAYA NAGAR", "UTTAR PRADESH|SHRAVASTI": "SHRAWASTI", "UTTAR PRADESH|SANT KABEER NAGAR": "SANT KABIR NAGAR",
  "UTTAR PRADESH|MAHARAJGANJ": "MAHRAJGANJ", "UTTARAKHAND|UDAM SINGH NAGAR": "UDHAM SINGH NAGAR", "UTTARAKHAND|PAURI GARHWAL": "GARHWAL",
  "UTTARAKHAND|HARIDWAR": "HARDWAR", "RAJASTHAN|JALORE": "JALOR", "GUJARAT|DANG": "THE DANGS", "MAHARASHTRA|GONDIA": "GONDIYA",
  "MAHARASHTRA|BULDHANA": "BULDANA", "MADHYA PRADESH|EAST NIMAR": "KHANDWA EAST NIMAR", "MADHYA PRADESH|WEST NIMAR": "KHARGONE WEST NIMAR",
  "CHHATTISGARH|KABIRDHAM": "KABEERDHAM", "CHHATTISGARH|DANTEWADA": "DAKSHIN BASTAR DANTEWADA", "CHHATTISGARH|KANKER": "UTTAR BASTAR KANKER",
  "CHHATTISGARH|KOREA": "KORIYA", "ANDHRA PRADESH|VISAKHAPATANAM": "VISAKHAPATNAM", "KARNATAKA|DAVANGERE": "DAVANAGERE",
  "TAMIL NADU|KANCHIPURAM": "KANCHEEPURAM", "TAMIL NADU|TUTICORIN": "THOOTHUKKUDI", "PUDUCHERRY|PONDICHERRY": "PUDUCHERRY",
  "WEST BENGAL|24 PARAGANAS NORTH": "NORTH TWENTY FOUR PARGANAS", "WEST BENGAL|24 PARAGANAS SOUTH": "SOUTH TWENTY FOUR PARGANAS",
  "WEST BENGAL|MEDINIPUR WEST": "PASCHIM MEDINIPUR", "WEST BENGAL|MEDINIPUR EAST": "PURBA MEDINIPUR",
  "WEST BENGAL|DINAJPUR DAKSHIN": "DAKSHIN DINAJPUR", "WEST BENGAL|DINAJPUR UTTAR": "UTTAR DINAJPUR", "WEST BENGAL|COOCHBEHAR": "KOCH BIHAR",
  "ANDAMAN AND NICOBAR ISLANDS|SOUTH ANDAMANS": "SOUTH ANDAMAN", "ASSAM|MARIGAON": "MORIGAON",   "HARYANA|GURUGRAM": "GURGAON", "HARYANA|NUH": "MEWAT",
  "UTTAR PRADESH|PRAYAGRAJ": "ALLAHABAD", "UTTAR PRADESH|AYODHYA": "FAIZABAD",
  "UTTAR PRADESH|BHADOHI": "SANT RAVIDAS NAGAR BHADOHI", "UTTAR PRADESH|KASGANJ": "KANSHIRAM NAGAR",
  "UTTAR PRADESH|AMROHA": "JYOTIBA PHULE NAGAR",
  "KARNATAKA|BENGALURU URBAN": "BANGALORE", "KARNATAKA|BENGALURU": "BANGALORE", "KARNATAKA|BENGALURU RURAL": "BANGALORE RURAL",
  "KARNATAKA|MYSURU": "MYSORE", "KARNATAKA|BELAGAVI": "BELGAUM", "KARNATAKA|KALABURAGI": "GULBARGA",
  "KARNATAKA|VIJAYAPURA": "BIJAPUR", "KARNATAKA|SHIVAMOGGA": "SHIMOGA", "KARNATAKA|TUMAKURU": "TUMKUR",
  "KARNATAKA|CHIKKAMAGALURU": "CHIKMAGALUR", "KARNATAKA|BALLARI": "BELLARY", "KARNATAKA|MANGALURU": "DAKSHINA KANNADA",
  "KARNATAKA|CHAMARAJANAGARA": "CHAMARAJANAGAR", "KARNATAKA|UTTARA KANNADA": "UTTARA KANNADA",
  "MAHARASHTRA|CHHATRAPATI SAMBHAJINAGAR": "AURANGABAD", "MAHARASHTRA|DHARASHIV": "OSMANABAD",
  "MAHARASHTRA|AHILYANAGAR": "AHMADNAGAR", "MAHARASHTRA|AHMEDNAGAR": "AHMADNAGAR", "MAHARASHTRA|BEED": "BID",
  "MAHARASHTRA|RAIGARH": "RAIGARH", "MAHARASHTRA|RAIGAD": "RAIGARH",
  "ODISHA|BALASORE": "BALESHWAR", "ODISHA|KEONJHAR": "KENDUJHAR", "ODISHA|BOUDH": "BAUDH", "ODISHA|SONEPUR": "SUBARNAPUR",
  "ODISHA|JAJPUR": "JAJAPUR", "ODISHA|DEOGARH": "DEBAGARH", "ODISHA|ANGUL": "ANUGUL", "ODISHA|NABARANGPUR": "NABARANGAPUR",
  "WEST BENGAL|HOOGHLY": "HUGLI", "WEST BENGAL|HOWRAH": "HAORA", "WEST BENGAL|PURULIA": "PURULIYA",
  "WEST BENGAL|COOCH BEHAR": "KOCH BIHAR", "WEST BENGAL|DARJEELING": "DARJILING", "WEST BENGAL|MALDA": "MALDAH",
  "WEST BENGAL|SOUTH 24 PARGANAS": "SOUTH TWENTY FOUR PARGANAS", "WEST BENGAL|NORTH 24 PARGANAS": "NORTH TWENTY FOUR PARGANAS",
  "WEST BENGAL|KOLKATA": "KOLKATA",
  "ASSAM|KAMRUP METRO": "KAMRUP METROPOLITAN", "ASSAM|SIVASAGAR": "SIBSAGAR",
  "PUNJAB|SAS NAGAR": "SAHIBZADA AJIT SINGH NAGAR", "PUNJAB|MOHALI": "SAHIBZADA AJIT SINGH NAGAR", "PUNJAB|ROPAR": "RUPNAGAR",
  "PUNJAB|NAWANSHAHR": "SHAHID BHAGAT SINGH NAGAR", "PUNJAB|SHAHEED BHAGAT SINGH NAGAR": "SHAHID BHAGAT SINGH NAGAR",
  "TAMIL NADU|TIRUVALLUR": "THIRUVALLUR", "TAMIL NADU|KANYAKUMARI": "KANNIYAKUMARI", "TAMIL NADU|THOOTHUKUDI": "THOOTHUKKUDI",
  "TAMIL NADU|TIRUCHIRAPPALLI": "TIRUCHIRAPPALLI", "TAMIL NADU|VILLUPURAM": "VILUPPURAM", "TAMIL NADU|NILGIRIS": "THE NILGIRIS",
  "GUJARAT|AHMEDABAD": "AHMADABAD", "GUJARAT|DAHOD": "DOHAD", "GUJARAT|PANCHMAHAL": "PANCH MAHALS", "GUJARAT|MEHSANA": "MAHESANA",
  "GUJARAT|BANASKANTHA": "BANAS KANTHA", "GUJARAT|SABARKANTHA": "SABAR KANTHA", "GUJARAT|KUTCH": "KACHCHH", "GUJARAT|DANGS": "THE DANGS",
  "RAJASTHAN|CHITTORGARH": "CHITTAURGARH", "RAJASTHAN|JHUNJHUNU": "JHUNJHUNUN", "RAJASTHAN|DHOLPUR": "DHAULPUR",
  "MADHYA PRADESH|NARSINGHPUR": "NARSIMHAPUR", "MADHYA PRADESH|KHANDWA": "KHANDWA EAST NIMAR", "MADHYA PRADESH|KHARGONE": "KHARGONE WEST NIMAR",
  "ANDHRA PRADESH|NELLORE": "SRI POTTI SRIRAMULU NELLORE", "ANDHRA PRADESH|SPSR NELLORE": "SRI POTTI SRIRAMULU NELLORE",
  "ANDHRA PRADESH|KADAPA": "Y S R", "ANDHRA PRADESH|YSR KADAPA": "Y S R", "ANDHRA PRADESH|CUDDAPAH": "Y S R",
  "TELANGANA|RANGA REDDY": "RANGAREDDY", "TELANGANA|MAHABUBNAGAR": "MAHBUBNAGAR",
  "JAMMU AND KASHMIR|BARAMULLA": "BARAMULA", "JAMMU AND KASHMIR|BADGAM": "BADGAM", "JAMMU AND KASHMIR|SHOPIAN": "SHUPIYAN",
  "BIHAR|PURNEA": "PURNIA", "BIHAR|EAST CHAMPARAN": "PURBA CHAMPARAN", "BIHAR|WEST CHAMPARAN": "PASCHIM CHAMPARAN",
  "BIHAR|KAIMUR": "KAIMUR BHABUA", "JHARKHAND|EAST SINGHBHUM": "PURBI SINGHBHUM", "JHARKHAND|WEST SINGHBHUM": "PASHCHIMI SINGHBHUM",
  "JHARKHAND|SARAIKELA KHARSAWAN": "SARAIKELA KHARSAWAN", "JHARKHAND|SAHEBGANJ": "SAHIBGANJ", "JHARKHAND|KODERMA": "KODARMA",
};

/** Districts created after 2011: "STATE|NEW" → 2011 parent district name. Not exhaustive. */
const SPLIT_FROM: Record<string, string> = {
  "MAHARASHTRA|PALGHAR": "THANE",
  "RAJASTHAN|BALOTRA": "BARMER", "RAJASTHAN|KHAIRTHAL TIJARA": "ALWAR", "RAJASTHAN|BEAWAR": "AJMER",
  "RAJASTHAN|DIDWANA KUCHAMAN": "NAGAUR", "RAJASTHAN|PHALODI": "JODHPUR", "RAJASTHAN|SALUMBAR": "UDAIPUR",
  "RAJASTHAN|DEEG": "BHARATPUR", "RAJASTHAN|KOTPUTLI BEHROR": "JAIPUR",
  "TELANGANA|MEDCHAL MALKAJGIRI": "RANGAREDDY", "TELANGANA|VIKARABAD": "RANGAREDDY", "TELANGANA|SANGAREDDY": "MEDAK",
  "TELANGANA|SIDDIPET": "MEDAK", "TELANGANA|HANUMAKONDA": "WARANGAL", "TELANGANA|JANGOAN": "WARANGAL",
  "TELANGANA|MANCHERIAL": "ADILABAD", "TELANGANA|KUMURAM BHEEM ASIFABAD": "ADILABAD", "TELANGANA|JAGITIAL": "KARIMNAGAR",
  "TELANGANA|RAJANNA SIRCILLA": "KARIMNAGAR", "TELANGANA|PEDDAPALLI": "KARIMNAGAR", "TELANGANA|JAYASHANKAR BHUPALAPALLY": "WARANGAL",
  "TELANGANA|SURYAPET": "NALGONDA", "TELANGANA|YADADRI BHUVANAGIRI": "NALGONDA", "TELANGANA|KAMAREDDY": "NIZAMABAD",
  "TELANGANA|NIRMAL": "ADILABAD", "TELANGANA|WANAPARTHY": "MAHBUBNAGAR", "TELANGANA|NAGARKURNOOL": "MAHBUBNAGAR",
  "TELANGANA|JOGULAMBA GADWAL": "MAHBUBNAGAR", "TELANGANA|BHADRADRI KOTHAGUDEM": "KHAMMAM", "TELANGANA|MAHABUBABAD": "WARANGAL",
  "HARYANA|CHARKHI DADRI": "BHIWANI", "HARYANA|CHARKI DADRI": "BHIWANI", "PUNJAB|FAZILKA": "FIROZPUR", "PUNJAB|PATHANKOT": "GURDASPUR", "PUNJAB|MALERKOTLA": "SANGRUR",
  "GUJARAT|ARVALLI": "SABAR KANTHA", "GUJARAT|MAHISAGAR": "PANCH MAHALS", "GUJARAT|BOTAD": "BHAVNAGAR", "GUJARAT|MORBI": "RAJKOT",
  "GUJARAT|DEVBHUMI DWARKA": "JAMNAGAR", "GUJARAT|GIR SOMNATH": "JUNAGADH", "GUJARAT|CHHOTAUDEPUR": "VADODARA",
  "WEST BENGAL|ALIPURDUAR": "JALPAIGURI", "WEST BENGAL|KALIMPONG": "DARJILING", "WEST BENGAL|JHARGRAM": "PASCHIM MEDINIPUR",
  "WEST BENGAL|PASCHIM BARDHAMAN": "BARDDHAMAN", "WEST BENGAL|PURBA BARDHAMAN": "BARDDHAMAN",
  "MADHYA PRADESH|AGAR MALWA": "SHAJAPUR", "MADHYA PRADESH|NIWARI": "TIKAMGARH",
};

const compact = (s: string) => normalizePlace(s).replace(/ /g, "").replace(/DISTRICT$/, "");

export function makeCrosswalk(census: CensusImport) {
  const byName = censusDistrictsByName(census);
  const byCompact = new Map<string, CensusDistrict[]>();
  for (const d of Object.values(census.districts)) {
    const k = `${d.state}|${compact(d.name)}`;
    byCompact.set(k, [...(byCompact.get(k) ?? []), d]);
  }
  const cache = new Map<string, DistrictJoin>();
  // 2011 districts that later lost area to a new district: "STATE|PARENT" → children.
  const carvedOut = new Map<string, string[]>();
  for (const [k, parent] of Object.entries(SPLIT_FROM)) {
    const [state, child] = k.split("|");
    for (const s of STATE_TO_2011[state] ?? [state]) {
      const key = `${s}|${normalizePlace(parent)}`;
      carvedOut.set(key, [...(carvedOut.get(key) ?? []), child]);
    }
  }
  const shrunk = (j: DistrictJoin): DistrictJoin => {
    const children = j.to ? carvedOut.get(`${j.to.state}|${normalizePlace(j.to.name)}`) : undefined;
    if (!children || (j.method !== "exact_name" && j.method !== "renamed" && j.method !== "compact_name")) return j;
    return {
      ...j, confidence: j.confidence === "high" ? "medium" : j.confidence,
      notes: [...j.notes, `2011 figures for ${j.to!.name} also cover ${children.join(", ")}, carved out since; counts such as households overstate today's district.`],
    };
  };

  return function join(district: string, state: string): DistrictJoin {
    const D = normalizePlace(district), S = normalizePlace(state);
    const cacheKey = `${S}|${D}`;
    const hit = cache.get(cacheKey);
    if (hit) return hit;
    const states2011 = STATE_TO_2011[S] ?? [S];
    const notes: string[] = [];
    if (STATE_TO_2011[S]) notes.push(`${S} districts were recorded under ${states2011.join(" / ")} in 2011.`);
    const find = (index: Map<string, CensusDistrict[]>, name: string) => states2011.flatMap((s) => index.get(`${s}|${name}`) ?? []);
    let result: DistrictJoin;
    const exact = find(byName, D);
    const renamed = RENAMED[`${S}|${D}`] ? find(byName, normalizePlace(RENAMED[`${S}|${D}`])) : [];
    const parent = SPLIT_FROM[`${S}|${D}`] ? find(byName, normalizePlace(SPLIT_FROM[`${S}|${D}`])) : [];
    const loose = find(byCompact, compact(D));
    if (!D || !S) result = { from: { district: D, state: S }, to: null, method: "unmatched", confidence: "none", notes: ["No district or state to join."] };
    else if (exact.length === 1) result = { from: { district: D, state: S }, to: exact[0], method: "exact_name", confidence: STATE_TO_2011[S] ? "medium" : "high", notes };
    else if (renamed.length === 1) result = { from: { district: D, state: S }, to: renamed[0], method: "renamed", confidence: "high", notes: [...notes, `Renamed since 2011 (was ${renamed[0].name}).`] };
    else if (parent.length === 1) result = {
      from: { district: D, state: S }, to: parent[0], method: "parent_district", confidence: "low",
      notes: [...notes, `${D} was created after 2011 from ${parent[0].name}. 2011 figures describe the larger parent district.`],
    };
    else if (loose.length === 1) result = { from: { district: D, state: S }, to: loose[0], method: "compact_name", confidence: "medium", notes: [...notes, `Matched "${loose[0].name}" ignoring spaces and punctuation.`] };
    else result = {
      from: { district: D, state: S }, to: null, method: "unmatched", confidence: "none",
      notes: [...notes, exact.length > 1 ? "Several 2011 districts share this name." : "No 2011 district with this name; likely renamed or created after 2011."],
    };
    result = shrunk(result);
    cache.set(cacheKey, result);
    return result;
  };
}
