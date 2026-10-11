"use client";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
export function WorkflowBrand({entity,onChange,disabled=false}:{entity?:string;onChange?:(entity:string)=>void;disabled?:boolean}) {
  const workspace = useWorkspaceBootstrap();
  return (
    <header className="wf-brand">
      <span>
        thread<span>flo</span>
      </span>
      {workspace.data ? (
        <select
          aria-label="Current business location"
          value={entity||workspace.data.activeEntityId}
          disabled={disabled}
          onChange={(e) => {workspace.setActiveEntityId(e.target.value);onChange?.(e.target.value);}}
        >
          {workspace.data.entities.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      ) : null}
    </header>
  );
}
