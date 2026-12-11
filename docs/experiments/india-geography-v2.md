# India geographic and economic intelligence V2

**What this adds to the PIN lookup (V1).** Two working public-data importers: Census 2011 district statistics and NOAA daily station weather. It also adds a district crosswalk that records how each join was made and how far to trust it, area profiles, and four investigation views that put a merchant's aggregate orders next to area statistics. Every figure is labelled as one of three kinds: **real public data**, **mirror of public data**, or **synthetic merchant data**.

```bash
npm run test:geography          # PIN lookup + context tests, no network, < 2 s
npm run geography:context       # committed fixtures: Mumbai vs Barmer profiles and the four investigations
scripts/geography-fetch-public.sh 2019 2024        # full Census tables + GSOD into .cache/geography (not committed)
npm run geography:context -- --pca .cache/geography/pca-total.csv --hlpca .cache/geography/hlpca-total.csv \
  --gsod .cache/geography/gsod --window 2019-2024 [--directory <PIN CSV> --directory-source <manifest>]
THREADFLO_GEOGRAPHY_DEMO=1 npm run dev                # /internal/geography → "Area context" (operator only)
```

## 1. Findings that matter

1. **Census 2011 is the only free district-level source for households, population and household assets, and it is 15 years old.** Census 2027 enumeration runs in February 2027. Provisional results are expected around late 2027 and final tables around 2028. Everything built here keys on the 2011 district code, so newer figures can replace the 2011 ones when they arrive.
2. **District joins break where India redrew its map.** Of 754 district labels in the PIN mirror, 549 match a 2011 district by name. Another 80 match through a known rename and 7 after spelling clean-up. 40 match only a **parent** district (created after 2011, for example Palghar from Thane or Balotra from Barmer), and 78 have no 2011 equivalent, mostly new districts in Andhra Pradesh, Chhattisgarh, Tamil Nadu, Assam and the North-East. Telangana is recorded as Andhra Pradesh in 2011, so those joins are marked medium.
3. **83% of PINs (16,341 of 19,586) reach a 2011 district with high confidence.** Another 5% reach one at medium or low confidence. 5% are in districts with no 2011 match, and 7% can't be grouped to a district at all, because the PIN spans districts or states or has no place.
4. **Weather needs GSOD, not GHCN-Daily, for India.** GHCN-Daily mostly leaves out zero-rain days at Indian stations, so its monthly rainfall can't be computed (under 10% of dry-season days reported). GSOD reports about 96% of days. Even so, 60–80% of days carry no rain report and are counted as dry, so treat rainfall totals as approximate.
5. **Station density is thin.** 142 of 300 Indian WMO stations published GSOD data for 2024. For the 754 PIN-directory districts, the nearest such station is within 25 km for 147 districts, 25–75 km for 328 and beyond 75 km for 279 (median 61 km). Weather context works for metros and large towns and is only indicative for most rural districts.

## 2. Dataset survey

The cost column is the cost to collect; all of these are free to download.

| Category | Dataset | Level | Age / update | Licence | Access from here | Verdict |
|---|---|---|---|---|---|---|
| Demographics | **Census 2011 PCA and A-1** (ORGI) | District, sub-district, town/village | 2011; Census 2027 provisional results around late 2027 | Government publication; reuse with attribution, terms not verified | Official site readable in the founder's browser; full-table mirror on GitHub | **Built.** Households and population for all 640 districts verified against official A-1 |
| Demographics | WorldPop / GHSL gridded population | 100 m – 1 km grid | Annual modelled estimates | CC BY 4.0 | Hosts blocked here | Next step for current, sub-district estimates; needs raster tooling |
| Economic | **Census 2011 Houselisting PCA** (assets, amenities) | District | 2011 | As above | GitHub mirror | **Built** as part of the census import. **Not yet checked** against the official HH tables |
| Economic | HCES 2023-24 (MoSPI) household consumption | State, rural/urban; unit data for district-level work | 2023-24 | Government; unit data needs registration | Blocked here | Best current spending source; state level is too coarse for most merchant decisions |
| Economic | NFHS-5 district factsheets | 707 districts | 2019-21 | OGD / GODL | data.gov.in blocked here | Strong candidate: current districts, includes internet-use indicators (to verify) |
| Urban development | ESA WorldCover / GHSL built-up | 10 m – 100 m | 2020–2021 | CC BY 4.0 | AWS-hosted copies possible | Useful for urban/rural splits inside a district; raster work |
| Commercial | OpenStreetMap shops and markets | Point | Continuous | ODbL (share-alike on derived databases) | Extract hosts blocked here | Coverage uneven in India; good for metros, thin in rural districts |
| Logistics | **India Post PIN directory** (V1) | Post office | Monthly (official) / 2025 snapshot (mirror) | GODL / mirror terms unclear | Mirror used locally | Built in V1. Delivery outcomes must come from the merchant's courier data |
| Environment | **NOAA GSOD** | Station | Daily, near real time | Public domain (CC0) | **AWS Open Data, reachable** | **Built** |
| Environment | IMD gridded rainfall (0.25°) | Grid | Daily, 1901–present | Free with registration | Blocked here | Better for rural districts than stations; next weather step |
| Cultural calendar | Central Government holiday list (DoPT) + state gazettes | National / state | Annual | Government publication | Not fetched | Small, hand-curated table per year; regional festivals need state lists |

## 3. The geographic representation

- **Keys:** PIN (postal), current district label (from the PIN directory), and `census2011:SS-DDD` (2011 district code). A weather station is a point linked to an area by distance.
- **Every join records** its method (`exact_name`, `renamed`, `parent_district`, `compact_name`, `unmatched`) and confidence (`high`, `medium`, `low`, `none`), plus notes such as "Telangana districts were recorded under Andhra Pradesh in 2011".
- **Every fact records** its source, vintage, join and confidence (`AreaFact` in `lib/geography/context.ts`).
- **Separation:** merchant inputs are aggregate counts per PIN (`observed`). Public data (`public`) describes areas. Nothing is stored or inferred about individual customers.

## 4. Two contrasting markets (real public data)

| | Mumbai (district) | Mumbai Suburban | Barmer |
|---|---|---|---|
| Households, 2011 | 674,339 | 2,105,604 | 451,629 |
| Population density, people/km² | 19,652 | 20,980 | 92 |
| Urban share | 100% | 100% | 7% |
| Households with TV / computer with internet / two-wheeler (2011, mirror) | 85% / 19% / 17% | 85% / 20% / 15% | 12% / 0.6% / 9% |
| Nearest weather station | Santacruz, 1–16 km | Santacruz, 1 km | Barmer, 14 km |
| Rain, 2019–2024 average (GSOD) | about 3,300 mm, June–September | same station | about 450 mm, June–September |
| Hottest month | April | April | May (mean daily maximum about 43 °C) |
| PIN-directory coverage (mirror) | 33 PINs, 111 offices | 57 PINs, 118 offices | 28 PINs, 638 offices |

## 5. Investigations (synthetic merchant data)

The order, return and variant counts in `fixtures/geography/activity.synthetic.csv` are invented. They exist only to exercise the method on real public context. Screenshots: `docs/experiments/india-geography/geo-context-*.png`.

| Question | Method | What the demo shows |
|---|---|---|
| Where might a merchant test advertising? | Orders per 100k 2011 households against the merchant's own average, with a Poisson interval. Under 10 orders gives no reading | Thane and Hyderabad are under-reached with confidence, so they are test candidates. Mumbai is the existing strength and should be the comparison arm. Thane is marked low confidence because a Palghar PIN folds into it |
| Do regional preferences differ? | Variant share per district against the rest, with Wilson intervals. Under 30 units gives no reading | Beige is 62% of units in Barmer against 25% elsewhere, a clear difference. Jaisalmer has too few units to read |
| Where do delivery or returns need a look? | Return-to-origin share per district against the overall rate, with Wilson intervals. Under 20 shipments gives no reading | Barmer's 9 of 36 (25%, interval 14–41%) is above the 10% overall rate: check courier, COD and address quality |
| Which areas deserve more research? | Transparent score: 2011 households with TV (scaled) minus the current order rate (scaled). Every input is shown | Bengaluru and Thane come first (large base, few orders). This is a research list, not a forecast |

Run against the real PIN mirror, the same synthetic orders join 100% to a 2011 district (251 of 287 orders at high confidence). Bengaluru Urban joins Census "Bangalore" through the rename table.

## 6. Recommended next steps

1. **Check the asset shares** against the official Houselisting HH tables for a few districts. Households and population are already verified.
2. **Add NFHS-5 district indicators** (2019–21, current district boundaries). This reduces the 2011 vintage problem and covers new districts.
3. **Use the merchant's own courier outcomes** (from the Cash V2 and Shiprocket fixtures) in the return-to-origin view instead of synthetic counts. This is the investigation most likely to change a pilot decision.
4. **Add a festival calendar** table per state and year, so seasonal sales can be compared against regional holidays.
5. **For weather in rural districts,** use IMD gridded rainfall, which needs registration.

## 7. Provenance and verification log

- Census A-1 official file: `A-1_NO_OF_VILLAGES_TOWNS_HOUSEHOLDS_POPULATION_AND_AREA.xlsx` from censusindia.gov.in, read in the founder's browser on 11 Dec 2026, SHA-256 `6b649697ed5993da834b674173dab68e1ef9abb97e234155a80884c2fa4584f5`. Its sorted `state,district,households,population` lines hash to `76752ccd…86e0`, identical to the mirror's. The file was read in memory and not saved.
- Census mirror: `pigshell/india-census-2011` (`pca-total.csv`, `hlpca-total.csv`). The repository states no licence; only a six-district slice is committed.
- GSOD: `noaa-gsod-pds` on AWS Open Data, CC0, NOAA attribution requested. A trimmed 2023–2024 extract for Santacruz (43003) and Barmer (42435) is committed. Station list: GHCN-D `ghcnd-stations.txt`, Indian stations with WMO numbers.
- PIN directory: the Kaggle mirror (see the V1 write-up), used locally and not committed.
