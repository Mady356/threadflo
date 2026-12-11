"use client";

export type PilotEstimateView={
  id:string;kind:string;binding:string;approved_at:string|null;run:string|null;revoked_at:string|null;
  expires_at:string|null;status:string|null;decision:string|null;blocked:boolean;reserved:number;reported:number;
  unresolved:number;discrepancies:number;remaining:number|null;
  quote:{currency:string;minimumMinor:number|null;maximumMinor:number;retries:number;excludes:string[];
    lines:{key:string;quantity:number;rate:{price:{model:string;version:string}}}[];
    external:{wikimedia:number;youtube:number}};
};

export const pilotAmount=(minor:number,currency:string)=>{
  const format=new Intl.NumberFormat(undefined,{style:"currency",currency});
  return format.format(minor/10**(format.resolvedOptions().maximumFractionDigits??2));
};

export function PilotEstimate({estimate,busy,onConfirm}:{estimate:PilotEstimateView;busy:boolean;onConfirm:(input:Record<string,unknown>)=>void}) {
  const {quote:q}=estimate, money=(minor:number)=>pilotAmount(minor,q.currency);
  const expired=Boolean(estimate.expires_at && Date.parse(estimate.expires_at)<Date.now());
  return <article>
    <h3>{estimate.kind==="research"?"Research estimate":"Production estimate"}</h3>
    <p>Estimated provider cost {q.minimumMinor===null?"insufficient usage history":`${money(q.minimumMinor)} to ${money(q.maximumMinor)}`}</p>
    <p>Maximum {estimate.approved_at?"authorised":"proposed"} cost <strong>{money(q.maximumMinor)}</strong> · Overall allowance remaining {estimate.remaining===null?"unknown":money(estimate.remaining)}</p>
    <p>Reserved {money(estimate.reserved)} · Reported expenditure {money(estimate.reported)} · {estimate.unresolved} unresolved</p>
    {estimate.decision && <p>{estimate.decision==="approved"?"Cost for this approved export set":"Cost for this rejected candidate"} {estimate.unresolved?"unresolved":money(estimate.reported)}</p>}
    {estimate.blocked && <p role="status">Financial reconciliation required before another submission.</p>}
    <details><summary>Rates, operations and excluded costs</summary>
      <ul>{q.lines.map(({key,quantity,rate})=><li key={key}>{quantity} × {rate.price.model} · Rate {rate.price.version}</li>)}</ul>
      {(q.external.wikimedia>0||q.external.youtube>0) && <p>Public research calls limited to {q.external.wikimedia} Wikimedia and {q.external.youtube} YouTube requests.</p>}
      <p>{q.retries} extra generation retries. Excludes {q.excludes.join(", ")}.</p>
    </details>
    {!estimate.approved_at && <form className="in-creative-form" onSubmit={event=>{
      event.preventDefault();
      onConfirm({estimate:estimate.id,binding:estimate.binding,maximumMinor:q.maximumMinor,confirmed:true});
    }}>
      <label className="in-creative-check"><input type="checkbox" required /> I approve this exact plan and maximum charge.</label>
      <button disabled={busy||estimate.blocked||estimate.remaining===null||estimate.remaining<q.maximumMinor}>Approve maximum {money(q.maximumMinor)}</button>
    </form>}
    {estimate.approved_at&&!estimate.run && <p role="status">Spending approved. Awaiting operator activation.</p>}
    {(estimate.revoked_at||expired) && <p>New submissions stopped. Any accepted charges remain available for reconciliation.</p>}
  </article>;
}
