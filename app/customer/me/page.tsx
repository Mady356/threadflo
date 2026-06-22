"use client";

import Link from "next/link";
import { SoftCard } from "@/components/os/SoftCard";

export default function CustomerMePage() {
  return (
    <div className="mx-auto max-w-xl">
      <SoftCard className="p-5">
        <h1 className="font-display text-5xl text-ink">My Passport</h1>
        <p className="mt-3 text-sm font-bold text-ink/55">Customer OTP login is not configured yet, so the customer portal is hidden from the normal app experience.</p>
        <Link href="/customer/login" className="mt-5 inline-flex min-h-11 items-center rounded-full bg-sage px-5 text-sm font-black text-white">Go to login</Link>
      </SoftCard>
    </div>
  );
}
