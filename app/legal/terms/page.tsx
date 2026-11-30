import type { Metadata } from "next";
import { LEGAL, LegalPage } from "../legal";

export const metadata: Metadata = { title: "Terms of service · Threadflo" };

export default function Page() {
  return (
    <LegalPage title="Terms of service">
      <p>These terms apply when you use Threadflo. By creating an account or using the service you agree to them.</p>

      <h2>The service</h2>
      <p>
        Threadflo helps fashion and textile businesses manage products, stock, orders, payments and shipments, and can read data from
        services you connect. Some features are in pilot and may change.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>You must give accurate details and keep your sign-in secure.</li>
        <li>You are responsible for what people you invite to your business do in Threadflo.</li>
        <li>You must be 18 or older and allowed to act for the business you register.</li>
      </ul>

      <h2>Your data</h2>
      <p>
        Your business data belongs to you. You give us permission to store and process it only to provide Threadflo to you, as described
        in our <a href="/legal/privacy">privacy policy</a>. You can export or delete it.
      </p>

      <h2>Connected services</h2>
      <p>
        When you connect a service such as Meta Ads, Shopify, Zoho Books, Razorpay, Shiprocket, Delhivery or Tally, you authorise Threadflo
        to read the data you choose to share, using read-only access wherever the service offers it. Your use of those services stays
        subject to their own terms. You can disconnect any service at any time.
      </p>

      <h2>Acceptable use</h2>
      <p>Do not misuse Threadflo, attempt to access other businesses&rsquo; data, interfere with the service, or use it for anything unlawful.</p>

      <h2>Fees</h2>
      <p>[Describe pricing, or state that the pilot is free of charge.]</p>

      <h2>Availability and liability</h2>
      <p>
        We work to keep Threadflo available and accurate but provide it &ldquo;as is&rdquo;. Check important figures against your source
        systems. To the extent the law allows, we are not liable for indirect losses, and our total liability is limited to the fees you
        paid us in the 12 months before the claim.
      </p>

      <h2>Ending the service</h2>
      <p>You can stop using Threadflo and delete your account at any time. We may suspend accounts that break these terms, after notice where possible.</p>

      <h2>Law</h2>
      <p>These terms are governed by the laws of India, and the courts of {LEGAL.jurisdiction} have jurisdiction.</p>
    </LegalPage>
  );
}
