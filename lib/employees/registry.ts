/**
 * The AI employees a business can hire. PROPOSED: the names and the line-up wait for Maadhavan (2 January 2027).
 *
 * An employee is a name for work the app already does. It owns no stock, people, jobs or money: those are the shop's, and
 * everyone works on the same records. That is what lets one stand alone, and several be worth more together.
 *   alone      `jobs`. Maadhavan's rule (2 January 2027): each employee has to be worth buying by itself, so a job here may
 *              never need another employee or another area of the app. A test holds every entry to that.
 *   together   what it adds on top once the shop also uses Purchase, Production or Sales
 * To add one: an entry here, its switch in `released`, and its work in lib/employees/work.ts.
 */
import type { Parts } from "@/lib/whatsapp/model";
import { whatsappOn } from "@/lib/whatsapp/release";

export type EmployeeKey = "whatsapp";
export type EmployeeJob = { key: string; name: string; does: string };
export type Together = { with: keyof Parts; gives: string };
export type Employee = { key: EmployeeKey; name: string; does: string; never: string[]; /** What an owner has to know before hiring. */ risk: string | null; home: string; jobs: EmployeeJob[]; together: Together[]; /** Threadflo's own switch for a business, above the owner's. Read on the server only. */ released: (business: string) => boolean };

export const EMPLOYEES: Employee[] = [{
  key: "whatsapp", name: "WhatsApp Assistant", does: "Reads the chats and groups you choose and turns them into work you approve.", home: "/whatsapp", released: (business) => whatsappOn(business),
  jobs: [
    { key: "chats", name: "Your chats", does: "Finds orders, purchases, jobs, questions and promises in the chats and groups you choose." },
    { key: "bills", name: "Forwarded bills", does: "Turns a supplier’s bill you forward into a draft purchase." },
    { key: "karigars", name: "Karigar messages", does: "Keeps what karigars say is ready or promised, and brings it up on its day." },
  ],
  together: [
    { with: "purchase", gives: "A purchase you approve opens as a draft, with the supplier filled in." },
    { with: "production", gives: "A karigar’s message shows what is still with them and when it is due. A job you approve opens as a production order." },
    { with: "sales", gives: "A buyer’s question shows how many pieces are in the shop. An order you approve opens with the customer filled in." },
  ],
  risk: "WhatsApp could ban a linked number. It doesn’t allow apps like Threadflo, even ones that only read.",
  never: ["Send a message by itself", "Change stock, prices or accounts", "Show your chats to anyone else in the shop"],
}];
export const employee = (key: unknown) => EMPLOYEES.find((e) => e.key === key) ?? null;
export const releasedTo = (business: string) => EMPLOYEES.filter((e) => e.released(business));
