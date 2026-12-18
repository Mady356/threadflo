import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { Pool } from "pg";
import { validateProfile, type ClothingProfile } from "../lib/smart-capture/validation";
import type { OperationalActor } from "../lib/server/operational/authz";

export const fixtureId = (n: number) => `501f1000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const localActorId = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
export const owner: OperationalActor = {userId:localActorId(1),businessId:localActorId(2),businessGroupId:localActorId(3),role:"owner",isDemo:true};
export const branch = fixtureId(1), product = fixtureId(2), profileId = fixtureId(3), secondBranch = fixtureId(4), foreignProduct = fixtureId(5);
export const sourceAt = "2026-10-01T09:00:00.000Z", reviewAt = "2026-10-02T09:00:00.000Z";
const target = { component_id:"cap",region_id:null };

export async function seedPhase1(pool: Pool) {
  await pool.query("insert into businesses(id,name) values($1,'Creative fixture shop') on conflict do nothing", [owner.businessId]);
  await pool.query("insert into auth.users(id,email) values($1,'creative-fixture@example.invalid') on conflict do nothing", [owner.userId]);
  await pool.query("insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Fixture owner') on conflict do nothing", [owner.userId,owner.businessId]);
  await pool.query("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Creative fixture',$2,true) on conflict do nothing", [owner.businessGroupId,owner.businessId]);
  await pool.query("insert into company_entities(id,business_group_id,name) values($1,$3,'Cap fixture branch'),($2,$3,'Other fixture branch') on conflict do nothing", [branch,secondBranch,owner.businessGroupId]);
  await pool.query("insert into products(id,title,internal_code,status,category,business_group_id,current_entity_id) values($1,'Field Cap (synthetic)','CAP-FIX-01','active','Caps',$3,$4),($2,'Other branch cap','CAP-FIX-02','active','Caps',$3,$5) on conflict do nothing",
    [product,foreignProduct,owner.businessGroupId,branch,secondBranch]);
  const observation = { target, availability:"value" as const, basis:"staff_observed" as const, confidence_band:null,
    producer:{kind:"user" as const,actor_id:owner.userId}, evidence_ids:["cap-note"], run_id:null,
    created_at:sourceAt,raw_text:"private source wording",supersedes_observation_id:null };
  const profile = validateProfile({
    schema_version:"1.0.0",vocabulary_version:"1.0.0",profile_id:profileId,revision:7,
    subject:{organisation_id:owner.businessId,item_id:product,scope:"variant",variant_id:product,lot_id:null,piece_id:null},
    catalogue_kind:"unknown",components:[{component_id:"cap",category:"unknown",role:"primary",label:"Cap",region_slots:[]}],
    assets:[],analysis_runs:[],evidence:[{evidence_id:"cap-note",kind:"staff_note",actor_user_id:owner.userId,note:"private source note",at:sourceAt}],
    observations:[
      {...observation,observation_id:"cap-green",attribute_key:"colour.primary",value:"green"},
      {...observation,observation_id:"cap-secondary",attribute_key:"colour.secondary",value:["black"]},
      {...observation,observation_id:"cap-secondary-pending",attribute_key:"colour.secondary",value:["white"]},
      {...observation,observation_id:"cap-material-pending",attribute_key:"materials.fabric_name",value:["satin"]},
    ],
    review_events:[
      {decision_id:"review-cap-green",sequence:1,action:"accept",target,attribute_key:"colour.primary",observation_id:"cap-green",actor_user_id:owner.userId,at:reviewAt},
      {decision_id:"review-cap-secondary",sequence:2,action:"accept",target,attribute_key:"colour.secondary",observation_id:"cap-secondary",actor_user_id:owner.userId,at:reviewAt},
    ],
  } satisfies ClothingProfile);
  await pool.query(`insert into clothing_profiles(id,business_id,user_id,entity_id,target_type,target_id,line_id,document,revision)
    values($1,$2,$3,$4,'product',$5,'phase1-cap',$6,$7) on conflict(id) do nothing`, [profileId,owner.businessId,owner.userId,branch,product,profile,profile.revision]);
  return profile;
}

export async function fixtureImages(output: string, transparent=false) {
  await mkdir(output,{recursive:true});
  const paths = [ "cap-front.png", "cap-side.png", "fixture-logo.png" ].map(name=>join(output,name));
  // Original illustrated inputs for the synthetic cap, in two distinct views.
  for (const angle of [0,1]) {
    const crown = angle ? "M131 288 C130 157 201 90 355 103 C475 113 548 174 566 278 L485 319 Z" :
      "M134 300 C134 176 201 92 344 91 C471 91 541 166 560 299 Q347 326 134 300 Z";
    const brim = angle ? "M343 292 C491 266 625 266 692 301 Q748 342 673 388 C563 424 448 385 343 337 Z" :
      "M182 299 Q351 273 517 299 C631 321 661 368 595 403 Q351 454 111 402 C57 363 84 323 182 299 Z";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="490" viewBox="0 0 760 490">
    <defs><linearGradient id="cloth"><stop stop-color="#243d32"/><stop offset=".48" stop-color="#597561"/><stop offset="1" stop-color="#2d4739"/></linearGradient><linearGradient id="brim" x2="0" y2="1"><stop stop-color="#435d4c"/><stop offset="1" stop-color="#1c2f25"/></linearGradient><radialGradient id="bg"><stop stop-color="#e9e7d8"/><stop offset="1" stop-color="#c9cdbc"/></radialGradient></defs>
    ${transparent?"":'<path fill="url(#bg)" d="M0 0h760v490H0z"/><ellipse cx="382" cy="409" rx="292" ry="39" fill="#788271" opacity=".25"/>'}
    <path fill="url(#cloth)" d="${crown}" stroke="#263e31" stroke-width="5"/>
    <path d="M337 100 Q253 174 251 297 M352 100 Q427 153 443 296" fill="none" stroke="#b2bba1" stroke-opacity=".48" stroke-width="2" stroke-dasharray="3 4"/>
    <path d="${brim}" fill="url(#brim)" stroke="#243b2e" stroke-width="5"/>
    <path d="${angle ? "M398 325 Q548 378 695 344 M398 333 Q551 390 693 354" : "M114 357 Q351 417 593 357 M116 366 Q351 429 590 366"}" fill="none" stroke="#8a9d80" stroke-opacity=".65" stroke-width="2"/>
    <ellipse cx="344" cy="93" rx="16" ry="6" fill="#54725c"/><circle cx="284" cy="186" r="4" fill="#283e34"/><circle cx="405" cy="187" r="4" fill="#283e34"/>
    </svg>`;
    await sharp(Buffer.from(svg)).png().toFile(paths[angle]);
  }
  await writeFile(paths[2],await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="90"><rect width="90" height="90" rx="20" fill="#203b2d"/><path d="M21 58l24-37 24 37m-39 0h31" fill="none" stroke="#fff1d4" stroke-width="6"/><text x="103" y="45" fill="#203b2d" font-family="sans-serif" font-size="35" font-weight="bold">CAP STUDY</text><text x="105" y="71" fill="#405244" font-family="sans-serif" font-size="18">FIXTURE MARK</text></svg>`)).png().toBuffer());
  return paths;
}
