import type { Metadata } from "next";
import { googleSignInOn } from "@/lib/auth/google";
import { picksAnywhere } from "@/lib/picks/release";
import { photoSearchReader } from "@/lib/photo-search/release";
import { Emails, LEGAL, LegalPage, Mail } from "../legal";

export const metadata: Metadata = { title: "Privacy policy · Threadflo" };

export default function Page() {
  const photoReader = photoSearchReader();
  return (
    <LegalPage title="Privacy policy">
      <p>
        This policy explains what personal and business data Threadflo collects, why, how long we keep it and the choices you
        have. It applies to the Threadflo app and website. Threadflo is run by {LEGAL.operator} (&ldquo;we&rdquo;).
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account details</strong>: your name, email address, phone number, business name and the role you hold in your business.</li>
        <li><strong>Business records you enter</strong>: products, photos, stock, orders, customers, suppliers, invoices and payments.</li>
        <li><strong>Data from services you connect</strong>, only after you choose to connect them: Meta Ads, Shopify, Zoho Books, Razorpay, Shiprocket, Delhivery and Tally (through Threadflo Bridge on your computer).</li>
        <li><strong>Technical data</strong>: device and browser type, IP address, and logs of errors and sign-ins, used to keep the service secure and working.</li>
      </ul>

      {googleSignInOn() ? <>
        <h2>Signing in with Google</h2>
        <p>If you continue with Google, Google gives us your name, email address and profile picture. We use them to sign you in and to show the owner of a business who is asking to join it. Threadflo:</p>
        <ul>
          <li>does not see your Google password, and does not ask for access to your Gmail, contacts, calendar or files;</li>
          <li>does not sell this data or use it to advertise.</li>
        </ul>
        <p>You can remove Threadflo from your Google account at any time. Write to <Emails /> to have your Threadflo account deleted.</p>
      </> : null}

      {picksAnywhere() ? <>
        <h2>Pages a shop sends you</h2>
        <p>A shop that uses Threadflo can send you a private link to pieces you liked. You do not sign in to open it. Threadflo:</p>
        <ul>
          <li>counts how many times the page is opened and how many hearts each piece gets, and keeps when it was last opened;</li>
          <li>keeps the day you choose to come, and when you chose it;</li>
          <li>shows this to the shop, and never who opened the page or who tapped;</li>
          <li>puts no cookies on your phone. Your phone itself remembers which hearts are yours.</li>
        </ul>
        <p>Anyone who has the link can open it. It closes after 30 days, or sooner if the shop stops it.</p>
      </> : null}

      {photoReader ? <>
        <h2>Finding pieces from a photo</h2>
        <p>A shop can turn on a part of Threadflo that finds its closest pieces from a picture, such as one a customer shows on a phone. While it is on:</p>
        <ul>
          <li>the shop&rsquo;s own item photos are sent to {photoReader}, which turns each into a list of numbers that is close for photos that look alike. We keep those numbers with the item;</li>
          <li>the part of a customer&rsquo;s picture with the garment in it is sent to {photoReader} in the same way, to compare it with the shop&rsquo;s items. We do not keep the picture or anything made from it;</li>
          <li>we keep for 180 days what the shop&rsquo;s staff noted about what was asked for, such as a colour or a price limit, and whether anything fitted. No name or number is kept with it.</li>
        </ul>
        <p>{photoReader} may process these photos outside India.</p>
      </> : null}

      <h2>If you are shopping on a store that uses Threadflo</h2>
      <p>A shop can add two parts of Threadflo to its own Shopify store. Each is off until the shop turns it on. We keep this data for that shop, and use it only for what is said here.</p>
      <ul>
        <li><strong>Asking for a sold out piece.</strong> If you leave your WhatsApp number, we keep it with the piece and size you asked for, so the shop can message you about it. It is deleted 60 days after you last asked, or sooner if you press &ldquo;Take my number back&rdquo;, the shop stops making the piece, or the shop disconnects Shopify.</li>
        <li><strong>Counting.</strong> We count how often a sold out size is picked or its page is opened. The count does not say who did it. If you refuse analytics in the store&rsquo;s own privacy choices, you are not counted.</li>
        <li><strong>The chat.</strong> What you write is answered by OpenAI, and the shop can read it. We remove phone, card and bank numbers and email addresses that we recognise before keeping it or sending it. What you wrote is deleted 30 days after your last message.</li>
        <li><strong>Your internet address</strong> is used to stop misuse. We keep it only as a scrambled code, which cannot be turned back once the day is over and is then deleted.</li>
      </ul>
      <p>To have something deleted, ask the shop or write to <Emails />.</p>

      <h2>Meta Ads data</h2>
      <p>If you connect Meta Ads, you sign in with Facebook Login for Business and choose which ad accounts to share. Threadflo:</p>
      <ul>
        <li>asks Meta only for <strong>read-only</strong> access (the <code>ads_read</code> permission);</li>
        <li>reads ad account details (name, ID, currency, time zone, status), campaigns (name, objective, status, budget) and daily performance (spend, impressions, clicks);</li>
        <li>stores only your access token (encrypted) and the selected ad account&rsquo;s ID, name, currency and time zone. Campaign and performance figures are fetched from Meta when you view them;</li>
        <li>never creates, changes, pauses or deletes ads, budgets or audiences, and never reads data about individual people who saw your ads;</li>
        <li>does not sell this data, share it with other businesses or use it to advertise.</li>
      </ul>
      <p>
        When you disconnect, we revoke Threadflo&rsquo;s access in Meta and delete the stored token and account details immediately.
        See <a href="/legal/data-deletion">Data deletion</a>.
      </p>

      <h2>How we use data</h2>
      <ul>
        <li>to provide Threadflo: show your records, reconcile orders, payments, shipments and accounts, and show reports;</li>
        <li>to keep accounts secure, prevent misuse and fix problems;</li>
        <li>to contact you about your account, support requests and important changes.</li>
      </ul>
      <p>We process personal data with your consent, which you give when you sign up or connect a service, and you can withdraw it at any time.</p>

      <h2>Reading with AI</h2>
      <p>
        When you scan or upload a bill or a job slip, add a product photo, or ask a question in Ask, Threadflo sends it to OpenAI,
        with any records needed to read or answer it. OpenAI may process it outside India. OpenAI says it does not use this data to
        train its models, and that it may keep it for up to 30 days to check for misuse. AI can make mistakes, so check what it reads
        before you save it.
      </p>

      <h2>Who we share data with</h2>
      <p>We do not sell personal data. We share it only with:</p>
      <ul>
        <li>the companies that run parts of Threadflo for us: Vercel (hosting), Supabase (database and files, stored in Singapore) and OpenAI (reading with AI and the store chat, above);</li>
        <li>the services you connect, when you ask Threadflo to read from them;</li>
        <li>authorities, when the law requires it.</li>
      </ul>

      <h2>How long we keep data</h2>
      <p>
        We keep your data while your account is active. When you delete your account or a connection, we delete the related data
        within 30 days, except records we must keep by law (for example, tax records), which we keep only for the period the law requires.
      </p>

      <h2>Security</h2>
      <p>Data is encrypted in transit. Access tokens for connected services are encrypted at rest and are never shown in the app.</p>

      <h2>Your rights</h2>
      <p>
        Under India&rsquo;s Digital Personal Data Protection Act, 2023 you can ask to access, correct or erase your personal data,
        withdraw consent, nominate someone to exercise these rights, and raise a grievance. Write to <Emails />.
      </p>

      <h2>Grievance officer</h2>
      <p>{LEGAL.grievanceOfficer}, <Mail to={LEGAL.grievanceEmail} />. We respond within 30 days.</p>

      <h2>Children</h2>
      <p>Threadflo is for businesses and is not meant for anyone under 18.</p>

      <h2>Changes</h2>
      <p>We will post changes here and tell you in the app or by email before material changes take effect.</p>
    </LegalPage>
  );
}
