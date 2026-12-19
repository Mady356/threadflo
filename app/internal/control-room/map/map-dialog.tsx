"use client";

import { useEffect, useRef, type ReactNode } from "react";
import styles from "./workspace.module.css";

export function MapDialog({ label, close, children }: { label: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open) dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);
  return <dialog className={styles.mapDialog} ref={ref} aria-label={label}
    onCancel={event => { event.preventDefault(); close(); }}>
    {children}
  </dialog>;
}
