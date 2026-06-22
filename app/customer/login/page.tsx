"use client";

import Link from "next/link";
import { useState } from "react";
import { SoftCard } from "@/components/os/SoftCard";
import { useOSStore } from "@/lib/os-store";

export default function CustomerLoginPage() {
  const s = useOSStore();
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");

  const startOtp = () => {
    const result = s.startCustomerOtpLogin(phone);
    setMessage(result.error || "OTP sent.");
  };

  const verifyOtp = () => {
    const result = s.verifyCustomerOtp(phone);
    setMessage(result.error || "Phone verified.");
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <SoftCard className="p-5">
        <h1 className="font-display text-5xl text-ink">Customer Login</h1>
        <p className="mt-3 text-sm font-bold text-ink/55">Mobile OTP login is prepared but not enabled until an auth provider is configured.</p>
        <div className="mt-5 grid gap-3">
          <input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Phone number" className="min-h-12 rounded-2xl bg-sageSoft px-4 text-sm font-black outline-none" />
          <button onClick={startOtp} className="min-h-12 rounded-full bg-sage px-5 text-sm font-black text-white">Send OTP</button>
          <button onClick={verifyOtp} className="min-h-12 rounded-full bg-white px-5 text-sm font-black text-ink ring-1 ring-border">Verify OTP</button>
        </div>
        {message && <p className="mt-4 rounded-2xl bg-sageSoft p-3 text-sm font-black text-ink/65">{message}</p>}
      </SoftCard>
      <Link href="/sales" className="inline-flex min-h-11 items-center rounded-full bg-white px-5 text-sm font-black text-ink ring-1 ring-border">Back to Sales</Link>
    </div>
  );
}
