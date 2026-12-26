/**
 * A WhatsApp row on HQ Sales, as the founder API sends it. Plain words only: no message text,
 * no chat ids, and a masked number for a contact the owner has not named.
 */
export type WhatsAppAttention = {
  /** The account's label, e.g. "Advik outreach". */
  account: string;
  /** Whether the reading founder owns the number. */
  mine: boolean;
  /** The owner's name for the contact, else a masked number. */
  contact: string;
  /** The contact is a group. Its name is the one the owner picked it by. */
  group?: boolean;
  /** reply: they wrote last and it has waited past the reply window. follow_up: we wrote last and they have not answered.
   *  offline: the Mac connector has stopped, so the other rows may be out of date (contact is then why, in plain words). */
  kind: "reply" | "follow_up" | "offline";
  /** "5 hours" or "3 days". */
  waited: string;
  /** When the last message was sent. */
  since: string;
};
