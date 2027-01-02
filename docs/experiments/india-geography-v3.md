# India geographic intelligence V3

**What V3 adds to V2.** Four new public sources, each with an importer, a source manifest and a committed district slice:
- NFHS-5 district survey (2019-21)
- VIIRS night-time lights (2012-2024)
- Overture Maps places
- HCES 2023-24 state spending and the 2027 holiday calendar

V3 also adds an import interface for courier delivery and return-to-origin (RTO) outcomes, with synthetic fixtures. Finally, it keys district evidence by today's district (the PIN directory label) rather than the 2011 district, and uses that evidence for four decisions: regional advertising, assortment, shipping risk and market expansion.

Every figure is labelled as **real public data**, **mirror of public data** or **synthetic merchant data**. Area statistics describe districts. They are never used to label, score or target an individual customer.

```bash
npm run test:geography                 # PIN, V2 context and V3 tests; no network
npm run geography:v3                   # committed fixtures: four decisions on synthetic orders and courier outcomes
npm run geography:sources -- --verify  # list sources, check cached downloads against recorded SHA-256
scripts/geography-fetch-public.sh 2022 2024                    # full public files into .cache/geography (outside git)
GSOD_ALL=1 scripts/geography-fetch-public.sh 2022 2024         # plus GSOD for every Indian WMO station
python3 -I scripts/geography-overture-places.py extract 2026-11-18.0
python3 -I scripts/geography-overture-places.py count --directory <pincode.csv>
npm run geography:v3 -- --full --directory <pincode.csv> --directory-source fixtures/geography/kaggle-mirror.source.example.json
THREADFLO_GEOGRAPHY_DEMO=1 npm run dev  # /internal/geography → "District decisions" (operator only)
```

## 1. Findings that matter

1. **NFHS-5 removes most of the 2011 problem.** It is a 2019-21 survey of 707 districts as they were then.
   - Of the 754 current district labels in the PIN directory, 605 match an NFHS-5 district by name, 81 at medium confidence and 18 at low. Only 50 (7%) have no NFHS-5 district, almost all created after 2021 (the 2022 Andhra Pradesh districts, the 2023 Rajasthan districts and several in the North-East).
   - Census 2011 leaves 78 labels unmatched and 40 more only at parent-district level.
   - At PIN level, 17,469 of 18,228 groupable PINs reach at least one of the two. 169 PINs reach only NFHS-5.
2. **District figures need a carve-out flag in both directions.**
   - V2 already marked new districts (Palghar, Balotra) as low confidence, because 2011 figures describe the larger parent.
   - V3 also marks the parents (Thane, Barmer, Jaipur and others) as medium. Their 2011 household counts include the areas carved out later, so reach "per 2011 household" understates penetration there.
   - With this rule, 589 of 754 district labels join to Census 2011 at high confidence (V2: 549 exact plus 80 renamed, all high).
   - At PIN level, high-confidence Census joins fall from V2's 16,341 to 15,427; the difference moves to medium (1,227 PINs).
3. **Night-time light totals mislead; intensity does not.**
   - Barmer's total radiance (22,050) is more than five times Mumbai's (3,955), because of district area and the Barmer oil fields.
   - Mean radiance per pixel is the usable measure. It rank-correlates 0.40 with 2011 TV ownership across 636 districts, while light per household correlates only 0.11.
   - Light *growth* runs opposite to assets (-0.41): it marks electrification and catch-up, not spending power. V3 does not use growth to rank districts.
4. **Mapped shops are the strongest new commercial signal.**
   - Overture lists about 5.5 million places inside India's bounding box. About 3.16 million are open, have confidence of at least 0.5, and lie within 10 km of a post office.
   - Of the 754 districts, 753 get counts. Apparel stores per household rank-correlate 0.71 with 2011 TV ownership.
   - Coverage follows Overture's sources, so it is denser in metros and thinner in rural districts.
5. **Spending is only available by state.** HCES 2023-24 gives average monthly per-capita spending by state, rural and urban (for example Rajasthan ₹4,510 rural and ₹6,574 urban). A district reading built from it is a state figure weighted by the 2011 urban share and is labelled that way. District estimates would need the unit-level data.
6. **Courier exports can be imported without touching personal data.** The importer reads only operational columns: shipment id, destination PIN, courier, payment mode, status, timestamps and attempts. It ignores name, phone, address and similar columns, and reports their *names* only. It collapses replays and status updates to one outcome per shipment. Neither shipment ids nor any personal value appears in its output.
7. **Weather now covers two-thirds of districts.** 142 Indian stations publish GSOD data. 495 of the 754 districts have one within 75 km (158 within 25 km).

## 2. Source survey (V3 additions; V1–V2 sources are in the earlier write-ups)

Collection cost is nil for all of these. Access means access from the build container; everything here was fetched or transcribed without paid services. Full provenance, hashes and licences are in `fixtures/geography/sources/manifest.json`.

| Category | Source | Level | Age / update | Licence | Reliability | Commercial value | Status |
|---|---|---|---|---|---|---|---|
| Socio-economic, current | **NFHS-5 district factsheets** (MoHFW/IIPS) | 707 districts, about 900 households sampled each | 2019-21; NFHS-6 fieldwork ran 2023-24, district results not yet out | Official data GODL-India (openly published factsheets); CSV is a community conversion | Survey estimates with sampling error; mirror values cross-checked for phase 1 only | Electricity, clean cooking fuel, sanitation, insurance, women's schooling, age structure: current-district proxies for living standards | **Built**; full file committed |
| Consumption | **HCES 2023-24** state MPCE (MoSPI) | State × rural/urban | Aug 2023 – Jul 2024 | Government publication | Official; transcribed from the factsheet | State spending level for pricing and assortment context | **Built** (36 rows) |
| Consumption, district | HCES 2023-24 unit-level data | Household (district estimable) | 2023-24 | Free with registration (MoSPI microdata portal) | Official; district samples small | True district spending, with intervals | Not attempted: registration and host blocked here |
| Economic activity | **VIIRS night lights**, district panel | 640 districts (2011 boundaries) | Annual 2012-2024 | EOG products with attribution; aggregation repo has no licence | Satellite; flares, ports and industry distort totals | Intensity as an urbanisation and activity proxy | **Built** |
| Commercial activity | **Overture Maps places** | Point | Monthly | CDLA-Permissive-2.0 | Uneven source coverage; confidence scores per place | Apparel stores and malls per household; competition and retail density | **Built** (district counts) |
| Commercial activity | OpenStreetMap shops | Point | Continuous | ODbL (share-alike) | Uneven in India | Overlaps Overture, which already includes OSM | Not needed |
| Logistics accessibility | PIN directory delivery offices (V1) | Post office | Monthly (official) | GODL / mirror | Post-office network only, not courier serviceability | Delivery offices per district, shown in shipping risk | **Built** (from V1 data) |
| Logistics outcomes | **Merchant courier exports** | Shipment → PIN | Live | Merchant's own data | Depends on export quality; replays common | RTO, COD exposure, speed, lateness, courier comparison | **Import interface built** (synthetic) |
| Logistics accessibility | PMGSY rural roads, courier serviceability lists | Village / PIN | Various | Mixed; courier lists are not public | – | Last-mile reach | Not attempted |
| Weather and seasonality | **NOAA GSOD**, all Indian stations | Station | Daily | Public domain | Official; 60–80% of days lack a rain report | Rain season and heat by district | **Extended** to all stations |
| Weather | IMD gridded rainfall (0.25°) | Grid | Daily | Free with registration | Official, best for rural districts | Better rural rainfall | Not attempted: registration |
| Cultural calendar | **DoPT 2027 gazetted holidays** | National | Annual | Government order | Transcribed from a staff-news copy of the O.M.; weekdays all agree | Festive-season timing (Diwali 29 Oct 2027, Dussehra 9 Oct) | **Built**; schema accepts state lists |
| Cultural calendar | State holiday gazettes (Onam, Pongal, Durga Puja, Bihu, Chhath) | State | Annual | Government publications | Official | Regional festival timing | Schema ready; not collected |

## 3. The representation (changes from V2)

- **Key by today's district.** A row is `district:STATE|DISTRICT` as the PIN directory names it, so Palghar is no longer folded into Thane. Each public source records its own join to that row:
  - Census 2011 and night lights: exact, renamed, compact name, parent district or unmatched.
  - NFHS-5: exact, compact name, via the 2011 district, or unmatched.
  - Places: by label.
  - Weather: by distance to the nearest station.
- **Two-way carve-out flag.** A new district joined to its 2011 parent is low confidence. A 2011 district that later lost area is medium confidence, with a note naming the districts carved out of it.
- **Census codes in mirrors are checked.** 15 of 641 codes in the NFHS conversion were wrong: the 13 residual Andhra Pradesh districts pointed at Telangana districts, plus Virudhunagar and Purba Barddhaman. The importer drops a code unless the 2011 name agrees. In a state where most codes disagree, it trusts only name agreements.
- **Separation.**
  - `observed`: the merchant's aggregate counts (orders, units by variant, courier outcomes per PIN and courier).
  - `public`: area facts with source, vintage and join.
  - The test suite asserts that `observed` holds only aggregates and that no personal value from a courier export reaches any output.

## 4. Two contrasting markets, with the new sources (real public data)

| | Mumbai (district) | Barmer |
|---|---|---|
| NFHS-5: households with clean cooking fuel | 98% | 27% |
| NFHS-5: population with electricity | 100% | 96% (67% in NFHS-4) |
| NFHS-5: households with health insurance cover | 31% | 98% (state scheme) |
| NFHS-5: women with 10+ years schooling | 71% | 26% |
| Night-light intensity, 2022–24 mean | 25.2 | 0.7 |
| Night-light total, 2022–24 | 3,955 | 22,050 (oil fields, area) |
| Overture places (apparel stores) | 30,842 (1,706) | 2,481 (86) |
| HCES 2023-24 state spending, weighted by 2011 urban share | ₹7,363 (Maharashtra urban; Mumbai is 100% urban) | ₹4,654 (Rajasthan, 7% urban) |
| Census 2011 join | exact, high | exact, **medium** (Balotra carved out in 2023) |
| Nearest GSOD station | Santacruz, 1–16 km | Barmer, 14–19 km (depends on the district centre used) |

## 5. Four decisions (synthetic merchant data)

Orders and variants come from `fixtures/geography/activity.synthetic.csv`. Courier outcomes come from `fixtures/geography/courier/aggregator-export.synthetic.csv`: 469 rows covering 430 shipments, with 20 exact replays, 15 superseded in-transit rows, 2 contradictory final statuses, 1 row without an AWB and 1 bad PIN. All of it is invented, written by `scripts/geography-courier-fixture.ts`. Screenshots are `docs/experiments/india-geography/geo-v3-*.png`.

| Decision | Method | What the demo shows (fixtures) |
|---|---|---|
| **Regional advertising** | Orders against the merchant's own average reach per 2011 household, with a Poisson interval (no reading under 10 orders). NFHS-5, night-light growth and state spending are shown beside it as context, not as inputs. | **Thane: test here** (40 orders against about 74 at average reach), marked medium because 2011 Thane included Palghar. **Mumbai and Barmer: comparison areas.** Hyderabad: no change. Bengaluru, Jaisalmer and Palghar: too few orders. |
| **Assortment** | Variant share per district against the rest of the merchant's sales, with Wilson intervals (no reading under 30 units). Climate and the holiday window are attached. | **Barmer: Beige over-represented** (62% against 25%) and Black under-represented. Rain season June–September, hottest month May. Gandhi Jayanti, Dussehra, Diwali and Guru Nanak's Birthday fall in the Sep–Nov 2027 window. |
| **Shipping risk** | RTO share of completed shipments against the merchant's overall rate, with Wilson intervals (no reading under 20). Alongside it: COD share and COD vs prepaid RTO, median and 90th-percentile delivery days, late share against the promised date (IST calendar day), first-attempt share, a courier comparison, rain season and post-office delivery coverage. | **Barmer: review.** RTO 40% (29–53%) against 11% overall. COD is 83% of shipments, and COD RTO is 46% against 10% prepaid. Median 8.2 days, 28% late. The two couriers do not differ clearly. Mumbai, Thane, Hyderabad and Bengaluru: normal. Palghar and Jaisalmer: too few shipments. |
| **Market expansion** | Unreached districts that resemble districts where the merchant already sells well (at least 20 orders). Similarity is the root-mean-square distance over five standardised indicators: households, night-light intensity, clean cooking fuel, women's schooling and apparel stores per household. Districts beyond 1 standard deviation are dropped. Districts an unplaced PIN may belong to count as possibly reached. A district flagged for RTO review is not used as a model. | Pune, Nagpur and Nashik resemble Thane (high confidence); Mysuru also resembles Thane (medium). Barmer is excluded as a model because of its RTO. |

**Full public run.** Same synthetic orders; all 754 districts in the PIN mirror; full Census, NFHS-5, night-light and Overture files; GSOD for all stations 2022–24.
- All 287 orders and 430 shipments are placed in a district. With the full directory, 400070 resolves to Mumbai Suburban.
- Expansion lookalikes for the four metro anchors: South, West and East Delhi; Pune; Kolkata; Chennai; Ranga Reddy; Coimbatore. These are plausible, which is a sanity check on the method, not evidence of demand.

## 6. Where joins are unreliable

- **Districts created after 2021** (50 labels): no NFHS-5. Where a 2011 parent exists, NFHS-5 and Census values come via the parent at low confidence.
- **2011 parents that lost area** (Thane, Barmer, Jaipur and others): household-based rates understate penetration. These are flagged medium.
- **Telangana**: 2011 figures sit under Andhra Pradesh. Names match, so the joins are medium.
- **PINs spanning districts** (1,206 in the mirror) and offices with the placeholder "NA" stay unplaced.
- **Place counts near district borders** can fall in the neighbouring district, because assignment is by nearest post office. 8,877 misplaced office coordinates were dropped first.
- **Weather** beyond 75 km of a station (259 districts) is left blank.

## 7. Decisions for the founder

1. **Licences (resolved for NFHS-5, 12 Dec 2026).** The district factsheets are openly published government data (GODL-India). The committed CSV is a community conversion of them that states no licence of its own. (Corrected 20 Dec 2026: an earlier note here cited "written approval from NFHS". What the founder holds is a DHS Program authorization, AuthLetter_236169 of 12 June 2026, for downloading DHS survey data. It does not apply to this file, and it forbids redistributing DHS microdata, so none is committed.) All 707 districts and every indicator are now committed as `fixtures/geography/public/nfhs5-districts.full.csv.gz` (587 KB). Its decompressed SHA-256 matches the manifest, and the importer keeps every indicator on request (`{ all: true }`). The VIIRS district panel is still committed only as a slice, because its aggregation repository states no licence.
2. **Real courier exports.** The importer is ready for a Shiprocket-style or courier-direct export. It needs one real export, with personal columns present or removed, to validate status vocabularies.
3. **Using expansion lookalikes in the product.** They are reasonable as research prompts. Before any automated targeting, decide whether the founder review screen should show them at all.

## 8. Recommended next steps

1. Validate the courier importer on one real export, then show shipping risk in the founder review screen next to COD policy.
2. Add HCES 2023-24 unit-level data (registration needed) for district spending with intervals.
3. Collect state holiday lists for the pilot merchants' top five states.
4. Swap NFHS-5 for NFHS-6 district factsheets when published; the importer accepts the same layout.
5. Bridge the existing GeoNames city matcher (`lib/intelligence/india-places.json`) to districts, so customer city labels can use this evidence without PINs.

## 9. Verification log

- **NFHS-5:** 707 districts and 8 indicators imported, 0 rows rejected.
  - Phase-1 values agree 2,696 of 2,696 with the CC BY 4.0 conversion. That conversion supplied this one's phase-1 data, so the check is not independent.
  - Census codes: 641 present, 15 discarded as wrong.
- **Night lights:** 640 districts × 13 years. 13 rows have no district (code 0) and are rejected. Names match Census for 620 districts; the other 20 are spellings of the same district.
- **Overture:** release 2026-11-18.0, 261 row groups read (of about 13 GB), 5,525,048 places in the box.
  - 1,842,215 are below 0.5 confidence or closed.
  - 3,156,880 are assigned within 10 km; 525,953 are beyond 10 km.
- **HCES:** the all-India figures (₹4,122 rural, ₹6,996 urban) match the published press note.
- **Holidays:** every weekday in the transcription matches its date.
- **Hashes:** cached-file SHA-256 values are recorded in the manifest. `npm run geography:sources -- --verify` reports OK for the census, NFHS, night-light and station files fetched on 11–12 Dec 2026.
