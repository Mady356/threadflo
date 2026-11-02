'use client';
import {useEffect,useRef,type ReactNode} from 'react';

/** Full-screen prototype surface with native modal focus isolation, not a sheet. */
export function ProductionFlow({label,children,onClose,locked=false}:{label:string;children:ReactNode;onClose:()=>void;locked?:boolean}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const element=dialog.current;if(element&&!element.open)element.showModal();return()=>{element?.close();};},[]);
 return <dialog ref={dialog} className="pr-flow-page" aria-label={label} onCancel={event=>{event.preventDefault();if(!locked&&!event.currentTarget.querySelector('[role="dialog"]'))onClose();}}>{children}</dialog>;
}
