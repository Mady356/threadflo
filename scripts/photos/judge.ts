// People judge the photos first, without seeing what the model said. The model is then compared with them.
import type { ClothingProfile } from "../../lib/smart-capture/validation";
import { photoFields } from "../../lib/server/photo-reading";

/** What a shop would search or filter by. Asking for all 18 details would tire people and spoil their answers. */
const ASKED: Record<string, string> = {
  "colour.primary": "Main colour", "pattern.family": "Pattern", "motif.family": "Motif", "work.appearance": "Work on it",
  "border.visual_width": "Border", "silhouette.cut": "Shape", "neckline.shape": "Neckline", "sleeve.length": "Sleeves",
};
export const UNSURE = "can't tell";
export type Question = { id: string; label: string; many: boolean; values: string[] };
/** file -> question -> values. No entry: left blank. [UNSURE]: a person says the photo does not show it. */
export type Answers = Record<string, Record<string, string[]>>;

export function questions(profile: ClothingProfile): Question[] {
  const seen = new Set<string>();
  return photoFields(profile, profile.assets.map((a) => a.asset_id)).flatMap((f) => {
    if (!ASKED[f.key] || seen.has(f.key)) return [];
    seen.add(f.key); return [{ id: f.key, label: ASKED[f.key], many: f.many, values: f.values }];
  });
}

/** Krippendorff's alpha for plain categories: 1 is full agreement, 0 is no better than chance. */
export function alpha(units: string[][]): number | null {
  const paired = units.filter((u) => u.length > 1), totals = new Map<string, number>(); let n = 0, apart = 0;
  for (const unit of paired) {
    n += unit.length; for (const v of unit) totals.set(v, (totals.get(v) ?? 0) + 1);
    for (let i = 0; i < unit.length; i++) for (let j = 0; j < unit.length; j++) if (i !== j && unit[i] !== unit[j]) apart += 1 / (unit.length - 1);
  }
  let chance = 0; for (const [a, x] of totals) for (const [b, y] of totals) if (a !== b) chance += x * y;
  if (n < 2) return null;
  return chance === 0 ? 1 : 1 - (apart / n) / (chance / (n * (n - 1)));
}

const same = (values: string[]) => [...values].sort().join("+");
export type Line = { label: string; right: number; wrong: number; missed: number; guessed: number; photos: number; agree: number | null; judges: number };
/** Right: everything the model said was also said by a person. Missed: people could tell, the model said nothing. Guessed: people could not tell, the model answered. */
export function compare(people: Answers[], model: Answers, labels: Record<string, string>): Line[] {
  return Object.entries(labels).map(([id, label]) => {
    const line: Line = { label, right: 0, wrong: 0, missed: 0, guessed: 0, photos: 0, agree: null, judges: 0 }, units: string[][] = [];
    for (const file of Object.keys(model)) {
      const said = people.map((p) => p[file]?.[id]).filter((v): v is string[] => Boolean(v?.length)); if (!said.length) continue;
      units.push(said.map(same)); line.photos++; line.judges = Math.max(line.judges, said.length);
      const truth = new Set(said.flat().filter((v) => v !== UNSURE)), read = model[file][id] ?? [];
      if (!truth.size) { if (read.length) line.guessed++; else line.right++; }
      else if (!read.length) line.missed++;
      else if (read.every((v) => truth.has(v))) line.right++; else line.wrong++;
    }
    line.agree = alpha(units); return line;
  }).filter((l) => l.photos);
}

export function report(name: string, lines: Line[]): string {
  const row = (cells: (string | number)[]) => cells.map((c, i) => String(c).padEnd(i ? 9 : 17)).join("").trimEnd();
  const two = lines.some((l) => l.judges > 1), sum = (key: "right" | "wrong" | "missed" | "guessed" | "photos") => lines.reduce((n, l) => n + l[key], 0);
  // Under 20 photos one odd answer swings this number, so it is shown but not acted on.
  const split = lines.filter((l) => l.judges > 1 && l.photos >= 20 && l.agree !== null && l.agree < 0.667).map((l) => l.label);
  return [`${name}`, row(["", "photos", "right", "wrong", "missed", "guessed", ...(two ? ["people agree"] : [])]),
    ...lines.map((l) => row([l.label, l.photos, l.right, l.wrong, l.missed, l.guessed, ...(two ? [l.agree === null ? "-" : l.agree.toFixed(2)] : [])])),
    row(["All", sum("photos"), sum("right"), sum("wrong"), sum("missed"), sum("guessed")]),
    ...(two ? [] : ["Only one person judged these. Ask a second person, to see which details people themselves agree on."]),
    ...(split.length ? [`People often disagreed on: ${split.join(", ")}. Do not blame the model for these: change or drop the choices.`] : [])].join("\n");
}

const safe = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");
/** One page that works offline from the photo folder. It never shows a model's answer. */
export const judgePage = (photos: { file: string; questions: Question[] }[]) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Judge the photos</title>
<style>body{margin:0;font:16px system-ui;color:#1d2433;background:#fff}main{max-width:1100px;margin:auto;padding:20px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px}img{width:100%;max-height:82vh;object-fit:contain;background:#f4f5f8;border-radius:12px;position:sticky;top:20px}h1{font-size:18px;margin:0 0 4px}h2{font-size:15px;margin:18px 0 6px}p{margin:0;color:#5b6478}button{font:inherit;min-height:44px;padding:6px 14px;margin:0 6px 6px 0;border:1px solid #cfd5e2;border-radius:10px;background:#fff;color:inherit;cursor:pointer}button[aria-pressed=true],.go{background:#3f5aa6;border-color:#3f5aa6;color:#fff}input{font:inherit;min-height:44px;padding:0 12px;border:1px solid #cfd5e2;border-radius:10px;margin-right:6px}nav{margin-top:20px}@media(max-width:760px){main{grid-template-columns:1fr}img{position:static;max-height:60vh}}</style>
<main id="app"></main><script>const photos=${safe(photos)},UNSURE=${safe(UNSURE)};let at=0,who="",answers={};const app=document.getElementById("app"),el=(t,p={},...k)=>{const e=Object.assign(document.createElement(t),p);e.append(...k);return e};
const key=()=>"photo-judge:"+who.toLowerCase(),keep=()=>{try{localStorage.setItem(key(),JSON.stringify(answers))}catch{}};
function save(){const a=el("a",{href:URL.createObjectURL(new Blob([JSON.stringify(answers,null,1)],{type:"application/json"})),download:"people-"+(who.toLowerCase().replace(/[^a-z0-9]+/g,"-")||"me")+".json"});a.click()}
function start(){const name=el("input",{placeholder:"Your first name"});app.replaceChildren(el("div",{},el("h1",{textContent:"Judge "+photos.length+" photos"}),el("p",{textContent:"Say only what you can see. Work alone, and choose “can't tell” when the photo does not show it."}),el("nav",{},name,el("button",{className:"go",textContent:"Start",onclick(){who=name.value.trim();if(!who)return name.focus();try{answers=JSON.parse(localStorage.getItem(key()))||{}}catch{}at=Math.max(0,photos.findIndex(p=>p.questions.some(q=>!(answers[p.file]||{})[q.id])));show()}}))))}
function show(){const p=photos[at],mine=answers[p.file]=answers[p.file]||{},side=el("div",{},el("h1",{textContent:"Photo "+(at+1)+" of "+photos.length}));
for(const q of p.questions){side.append(el("h2",{textContent:q.label+(q.many?" (choose all you see)":"")}));const box=el("div");for(const v of [...q.values,UNSURE])box.append(el("button",{textContent:v.replaceAll("_"," "),ariaPressed:String((mine[q.id]||[]).includes(v)),onclick(){const now=mine[q.id]||[];let next=now.includes(v)?now.filter(x=>x!==v):q.many&&v!==UNSURE?[...now.filter(x=>x!==UNSURE),v]:[v];if(next.length)mine[q.id]=next;else delete mine[q.id];keep();[...box.children].forEach((b,i)=>b.ariaPressed=String((mine[q.id]||[]).includes([...q.values,UNSURE][i])))}}));side.append(box)}
const nav=el("nav");if(at)nav.append(el("button",{textContent:"Back",onclick(){at--;show()}}));if(at<photos.length-1)nav.append(el("button",{className:"go",textContent:"Next photo",onclick(){at++;show();scrollTo(0,0)}}));nav.append(el("button",{className:at===photos.length-1?"go":"",textContent:"Save my answers",onclick:save}));side.append(nav);
app.replaceChildren(el("img",{src:p.file.split("/").map(encodeURIComponent).join("/"),alt:"Photo "+(at+1)}),side)}start()</script></html>`;
