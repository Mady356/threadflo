# India PIN geography lookup

**Question:** We have orders shipping to these PIN codes. Which places can we confidently group them into, and which need review?

**Status:** Importer, lookup, operator preview and tests are built and run against a **synthetic** directory in the official schema. Real public data has **not** been loaded. Section 2 says exactly what was and was not verified.

## 1. Run it

```bash
npm run test:geography                       # 95 assertions, <1 s, no network, no credentials

npm run geography:pin-lookup -- \
  --directory fixtures/geography/india-pin-directory.synthetic.csv \
  --source    fixtures/geography/india-pin-directory.synthetic.source.json \
  --prefix 400,344 \
  --orders    fixtures/geography/sample-orders.synthetic.csv \
  --out       fixtures/geography/sample-output.synthetic.json

# Operator preview at /internal/geography (and GET/POST /api/internal/geography/pin-lookup).
# Locally, without a Supabase project, opt in explicitly and sign in with development auth:
THREADFLO_GEOGRAPHY_DEMO=1 npm run dev       # then open /internal/geography
```

In any environment with Supabase configured, both the page and the API return 404 unless the signed-in user is listed in `THREADFLO_OPERATOR_USER_IDS`. The local opt-in needs all three: `NODE_ENV=development`, `THREADFLO_GEOGRAPHY_DEMO=1`, and no Supabase configuration. It only ever serves the synthetic fixture.

When an authorised copy of the official CSV is available, use the same command with a manifest whose `provenance` is `"official"` and which records `sourceUrl`, `version` (the portal's "updated" date) and `retrievedAt`. The importer prints the input's SHA-256 so a run can be reproduced.

## 2. Source: what was verified

| Item | Finding | How it was checked |
|---|---|---|
| Authoritative source | **All India Pincode Directory**, Department of Posts (India Post), on the Open Government Data Platform India: <https://data.gov.in/resource/all-india-pincode-directory-till-last-month> | Portal page (cached copy) and AIKosh mirror listing the Department of Posts as source organisation |
| Schema | `circlename, regionname, divisionname, officename, pincode, officetype, delivery, district, statename, latitude, longitude` | Portal page lists the first five; the remaining six are named in the description and in an OSM community post (Dec 2025). The importer requires all eleven and fails loudly otherwise |
| Granularity | One row per **post office**. A PIN can have one head/sub office plus many branch offices, so one PIN maps to many localities | Schema and description. Matches how the lookup treats PINs |
| Vintage | Updated monthly ("till last month"). Portal shows last update 03/10/2025; AIKosh shows "updated 26 Nov 2026" | Two listings disagree. **Record the date shown at download time** as `version` |
| Licence | Portal lists NDSAP; OGD datasets are released under the **Government Open Data License – India** (Gazette, 13 Feb 2017), which permits commercial and non-commercial use with attribution | India Post's OGD note (app.indiapost.gov.in/documents/media/OGD.pdf). The dataset-specific licence text was **not** viewable |
| Coverage | **Not verified.** Row count, share of offices with coordinates, and duplicate rate are unknown | data.gov.in and api.data.gov.in were unreachable from this environment (proxy-blocked in the container; 503 / navigation failure from the linked desktop browser on 11 Dec 2026) |

Because coverage and the dataset-specific terms could not be confirmed, this PR ships **no public rows**. The fixture uses real state and district names, but its office names, coordinates and office-to-PIN assignments are invented. The source manifest, CLI output, API response and preview all say "synthetic".

**Still needed from a founder:** download the CSV once from the portal (it asks for a name and email), record the "updated" date, and either commit a bounded slice (if the GODL attribution is acceptable) or keep it outside git and run the command above.

### Third-party mirror: Kaggle "All India Pincode Directory(2025)"

Suggested by a founder on 11 Dec 2026: <https://www.kaggle.com/datasets/shibin007/all-india-pincode-directory2025>. Reviewed from its public Kaggle page (Data Card and column preview). The file itself has **not** been downloaded.

| Check | Finding |
|---|---|
| Schema | The preview shows the same 11 columns as the OGD file (`circlename … longitude`). The description lists underscored names (`circle_name`, `delivery_status` …), which contradict the preview. The importer now accepts both spellings |
| Stated source | "India Post, combined with public geolocation datasets". The geolocation sources aren't named, so coordinates may not come from India Post |
| Licence | **Contradictory.** The sidebar says CC BY-SA 4.0 and the description says CC BY 4.0. An uploader can't relicense India Post data, so the GODL/NDSAP terms still govern the underlying rows |
| Vintage | Version 1, one 23.07 MB CSV, "updated a year ago", with no update cadence. It is a one-off snapshot, not the monthly official feed |
| Coverage (from the preview stats) | Office types BO 85%, PO 15%. Delivery 95%, "Non Delivery" 5%. PINs run 110001–900099. About 7% of latitudes are `NA` |
| Visible quality problems | Telangana rows with latitudes of 79.0, 35.9 and 39.6, which are impossible for that state. Mixed-case districts (`Jagitial` / `JANGOAN`). Office names without the B.O suffix. PIN 506143 split across Hanumakonda and Jangoan districts |

**Downloaded and run on 11 Dec 2026** (founder approved; Kaggle sign-in by the founder). File `all_india_pincode_directory_2025.csv`, dated 3 Nov 2025 inside the zip, SHA-256 `701ee84b…f062e5`, kept in the founder's Downloads folder and **not committed**.

| Measure | Whole file | Bounded slice `400,344` |
|---|---|---|
| Rows read / kept / rejected | 165,627 / 165,615 / 0 (12 exact duplicates) | 936 kept |
| PINs | 19,586 | 153 (Mumbai area 125, Barmer area 28) |
| PINs with several offices | 17,443 (89%) | 102 |
| PIN status: one office / one district / spans districts / spans states / no place | 2,026 / 16,202 / 1,206 / 52 / 100 | 1 PIN spans districts (400010: Mumbai and Mumbai Suburban) |
| Offices with `NA` as district or state | 715 | 14 |
| Offices without usable coordinates | 14,616 (8.8%) | 3 |
| Coordinates more than 1.5° from their district's median | 5,581 of 150,999 (3.7%) | n/a |

What the real file changed:

1. **Placeholder places.** 715 offices use the literal `NA` as district and state. The first run therefore reported 290 PINs "spanning states", 238 of them caused only by `NA`. The importer now treats such placeholders as unknown. It keeps those offices as localities and adds an `unplaced` status when no office on a PIN has a place. That leaves 52 genuine multi-state PINs, mostly Andhra Pradesh/Telangana and Puducherry/Tamil Nadu.
2. **District vintage lags.** Every 344 office, including the Balotra town offices on 344022, is filed under **Barmer**, though Balotra district was created in Aug 2023. District groups from this file reflect India Post's district field, not current administrative boundaries.
3. **The clear single-office case is rare.** Only about 10% of PINs have one office. Most PINs are a head or sub office plus several branch offices in one district, which the lookup groups at district level.

Our synthetic order sample run against the mirror slice: **46 of 56 orders (82%) group with confidence**, against 66% on the synthetic directory. The groups are Barmer 14, Mumbai 14, Mumbai Suburban 14 and Thane 4. The remaining 10 orders are the deliberate conflict, missing, invalid and outside-sample rows. The order counts are synthetic; the places come from the mirror.

**Verdict:** usable as a **mirror for local testing and coverage checks**, recorded with `provenance: "mirror"`. It is not the authoritative source, and it shouldn't be committed to the repo until the official file's terms are confirmed. Coordinates should not be trusted. The importer already ignores out-of-range points, but plausible-looking wrong points such as 35.9 for Telangana pass the India-wide range check.

## 3. What the lookup returns

The lookup only reports the level that every office on the PIN agrees on.

| Case | Status | Level | Grouped with confidence? |
|---|---|---|---|
| One delivery office | `resolved` | post office (+ district, state) | yes |
| Several offices, one district | `several_localities` | district; all offices listed, none picked | yes |
| Offices in several districts | `spans_districts` | state only; candidate districts listed | no, review |
| Offices in several states | `spans_states` | none | no, review |
| Order's state disagrees with source | `conflict` | none | no, review |
| In imported coverage, absent from source | `not_found` | none | no, review |
| Outside the imported slice | `outside_sample` | none | no, import more coverage |
| Not a 6-digit PIN | `invalid` | none | no, review |

A city on the order that isn't a district name (for example, "Navi Mumbai" for a Thane PIN) is noted but **not** treated as a conflict, because city and district names often differ. A claimed district that matches one candidate of a multi-district PIN is shown as a hint and never used to resolve the PIN.

Real-world reason the multi-district case matters: Balotra district was carved out of Barmer on 7 Aug 2023. A directory and an order sample from different months can legitimately disagree, so district joins need the source version recorded.

## 4. Sample result (synthetic directory, synthetic order counts)

Two contrasting markets: metro Mumbai/Thane (`400…`) and rural Barmer/Balotra (`344…`). Bengaluru is in the CSV but outside the imported slice.

- **56 orders, 11 PINs, 12 input rows.** `400 001` merges with `400001`. The Gujarat-claimed `344001` row stays separate so the conflict is visible.
- **37 orders (66%) grouped with confidence:** Mumbai 23 (400001, 400050), Barmer 10 (344001, 344022), Thane 4 (400612).
- **By level:** post office 25 (45%), district 12 (21%), state only 9 (16%), no level 10 (18%).
- **Review queue, 19 orders:** 400070 and 344708 span districts (9), 344001 says Gujarat (2), 400999 is not in the source (1), `40005O` is invalid (1), 560103 is outside the sample (6).

Full output: `fixtures/geography/sample-output.synthetic.json`. Screenshots: `docs/experiments/india-geography/`.

**What the numbers mean.** Ten orders to a PIN establish ten observed orders in this sample. In the output, observed counts (`observed`) are kept in a separate field from public attributes (`public`), and no population, demand or purchasing-power figure is produced.

## 5. Next public dataset worth joining

**Census 2011 Primary Census Abstract, district level** (Office of the Registrar General & Census Commissioner, <https://censusindia.gov.in/census.website/data>): households, population and urban share per district.

- **Decision it could improve:** which districts to treat as over- or under-served when choosing where to spend on regional ads or where to offer prepaid incentives. Today a merchant can only rank districts by raw orders, which mostly ranks them by size.
- **Valid join level:** district only, and only for PINs this lookup resolves to a single district (`resolved` or `several_localities`). It is not valid at PIN level. Districts created after 2011, such as Balotra, need a crosswalk through the Local Government Directory before joining. Census 2011 is fifteen years old, so treat it as a relative-size denominator, not a current population estimate.
- **How to test its value:** split one merchant's orders by time. Rank districts on the first 60 days by raw orders and by orders per 10,000 households. Check which ranking better predicts the next 60 days' orders, or the response to a district-targeted test. If the normalised ranking doesn't change the top-five list or doesn't predict better, the join isn't worth maintaining.
- **Not yet verified:** the Census portal's download terms and file format. They were not checked in this run.

## 6. Limits of this PR

- Synthetic directory only. No official rows have been imported or checked.
- The preview resolves an aggregate CSV pasted by an operator. It does not read merchant orders from the database, so no merchant data is joined or stored.
- The state alias list covers common two-letter codes and older names (Orissa, Pondicherry, Uttaranchal). District aliases are not normalised.
