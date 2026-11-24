"use client";
import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {PrototypeIcon} from './PrototypeIcon';

export function HomeHeader({title,action}:{title:string;action?:ReactNode}) {
  return <header className="tf-approved-home-header"><h1>{title}</h1>{action}</header>;
}

/** Store choices come from the authorised workspace, never prototype data. */
export function AppHeader({ entity, onChange, disabled = false, action, storeControl, className = "" }: {
  entity?: string; onChange?: (id: string) => void; disabled?: boolean; action?: ReactNode; storeControl?: ReactNode; className?: string;
}) {
  const workspace = useWorkspaceBootstrap();
  const data = workspace.data;
  return <header className={`tf-app-header ${className}`}>
    <span className="tf-wordmark" aria-label="Threadflo">thread<span>flo</span></span>
    {storeControl || (data?.entities.length ? <span className="tf-store-control"><PrototypeIcon name="store" size={14}/><select aria-label="Current business location" value={entity || data.activeEntityId}
      disabled={disabled} onChange={event => { workspace.setActiveEntityId(event.target.value); onChange?.(event.target.value); }}>
      {data.entities.map(store => <option key={store.id} value={store.id}>{store.name}</option>)}
    </select></span> : <span className="tf-cap">{data?.business.name || ""}</span>)}
    {action}
  </header>;
}
export function PrimaryActionBar({ children, className = "", flow=false }: { children: ReactNode; className?: string; flow?:boolean }) {
  return <footer className={`tf-primary-action-bar ${flow?'tf-action-bar-flow':''} ${className}`}>{children}</footer>;
}
export function RecordList({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <div className={`tf-record-list ${className}`} role="list" aria-label={label}>{children}</div>;
}
export function QuantityInput({ label, unit, id, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string; unit?: string }) {
  const generated = useId(), inputId = id || generated;
  return <label className="tf-quantity" htmlFor={inputId}><span>{label}</span><span>
    <input {...props} id={inputId} aria-label={props['aria-label'] || label} type="number" inputMode="decimal" min={props.min ?? 0} step={props.step ?? "any"}/>
    {unit ? <span>{unit}</span> : null}
  </span></label>;
}
export function LocationPicker({ label = "Location", value, locations, onChange, disabled }: {
  label?: string; value: string; locations: readonly { id: string; name: string }[];
  onChange: (value: string) => void; disabled?: boolean;
}) {
  return <label className="tf-location-picker"><span>{label}</span><select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">Choose location</option>{locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
  </select></label>;
}
