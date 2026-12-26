"use client";
import { ONBOARDING_COUNTRIES } from "@/lib/onboarding/phone";

export type Mobile = { country: string; number: string };
/** Kept as typed. No code is sent, so the hint says so. */
export function MobileField({ value, onChange, hint, disabled, error }: { value: Mobile; onChange: (value: Mobile) => void; hint: string; disabled?: boolean; error?: string }) {
  return <div className="tf-start-field" role="group" aria-label="Mobile number">
    <span>Mobile number</span>
    <div className="tf-start-mobile">
      <select aria-label="Country" value={value.country} disabled={disabled} onChange={(event) => onChange({ ...value, country: event.target.value })}>
        {ONBOARDING_COUNTRIES.map((country) => <option key={country.code} value={country.code}>{country.label}</option>)}
      </select>
      <input type="tel" inputMode="tel" autoComplete="tel-national" aria-label="Mobile number" maxLength={20} value={value.number} disabled={disabled}
        onChange={(event) => onChange({ ...value, number: event.target.value })} />
    </div>
    {error ? <p className="tf-start-error" role="alert">{error}</p> : <small>{hint}</small>}
  </div>;
}
