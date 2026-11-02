"use client";
import { AppHeader } from "./foundation";
export function WorkflowBrand({entity,onChange,disabled=false}:{entity?:string;onChange?:(entity:string)=>void;disabled?:boolean}) {
  return <AppHeader entity={entity} onChange={onChange} disabled={disabled}/>;
}
