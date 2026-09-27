"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft } from "lucide-react";
import { Screen } from "@/components/threadflo/ui";

const steps = ["Your name", "Organization", "First branch", "First location", "Item codes"];

export function SetupWizard() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [branch, setBranch] = useState("Main Store");
  const [location, setLocation] = useState("Main Store Floor");
  const [codes, setCodes] = useState("Yes, I use item codes");
  const complete = () => { localStorage.setItem("threadflo:setup-complete", "1"); router.replace("/"); };
  const next = () => step === steps.length - 1 ? complete() : setStep(v => v + 1);
  return <Screen title="Set up Threadflo" back={step ? undefined : "/login"}>
    <div className="tf-setup">
      <div className="tf-progress" aria-label={`Step ${step + 1} of ${steps.length}`}>{steps.map((label, i) => <span key={label} className={i <= step ? "active" : ""} />)}</div>
      <p className="tf-eyebrow">Step {step + 1} of {steps.length}</p>
      <h2>{steps[step]}</h2>
      <p className="tf-sub">You can change this later in More.</p>
      {step === 0 && <label className="tf-input"><span>Your name</span><input autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Meera" /></label>}
      {step === 1 && <label className="tf-input"><span>Organization name</span><input autoFocus value={organization} onChange={e => setOrganization(e.target.value)} placeholder="e.g. Ambala Fashion" /><small>Shown on documents and in your account.</small></label>}
      {step === 2 && <label className="tf-input"><span>First branch</span><input autoFocus value={branch} onChange={e => setBranch(e.target.value)} /></label>}
      {step === 3 && <label className="tf-input"><span>First location</span><input autoFocus value={location} onChange={e => setLocation(e.target.value)} /><small>Stock is counted at a location inside a branch.</small></label>}
      {step === 4 && <div className="tf-option-list">{["Yes, I use item codes", "No, name items as I go"].map(v => <button key={v} type="button" className={codes === v ? "selected" : ""} onClick={() => setCodes(v)}><span>{v}</span>{codes === v && <Check />}</button>)}</div>}
      <div className="tf-setup-footer"><button type="button" className="tf-button" disabled={!([name, organization][step] || step > 1)} onClick={() => step ? setStep(v => v - 1) : router.replace("/login")}><ChevronLeft />Back</button><button type="button" className="tf-button tf-primary" onClick={next}>{step === steps.length - 1 ? "Open Threadflo" : "Continue"}</button></div>
    </div>
  </Screen>;
}
