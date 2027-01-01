"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Notice } from "../connections/parts";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";

const PAGES = "/more/integrations/tells/view?", HOME = "/more/integrations/razorpay";
/** One reading, started by the tap that opened this page, then back to the page that asked for it. */
export function ReadRazorpayAgain() {
  const router = useRouter(), asked = useSearchParams().get("back") || "", back = asked.startsWith(PAGES) ? asked : HOME;
  const [error, setError] = useState(""), started = useRef(false);
  const read = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/integrations/razorpay/read", { method: "POST", credentials: "include" }), body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw Error(body?.error || "Razorpay could not be read. Try again.");
      router.replace(back);
    } catch (reason) { setError(reason instanceof TypeError ? "The connection was lost. Try again." : (reason as Error).message); }
  }, [back, router]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void read();
  }, [read]);
  return (
    <MoreSurface title="Razorpay" back={back} operationalHeader className="cx-screen" footer={<ActionLink variant={error ? "secondary" : "primary"} href={back}>Back</ActionLink>}>
      {error ? <><Notice tone="error" title="Razorpay could not be read">{error}</Notice><Button variant="primary" onClick={() => void read()}>Try again</Button></> : <p className="cx-status" role="status">Reading Razorpay… this can take a minute.</p>}
    </MoreSurface>
  );
}
