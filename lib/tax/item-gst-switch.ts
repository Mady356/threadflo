/**
 * GST for many items at once, and the turnover question in Business details.
 * NEXT_PUBLIC_THREADFLO_GST_SETUP is read when the app is built:
 *   1               on
 *   anything else   off (the default). Items get GST one by one, as before.
 * Before turning it on, apply supabase/migrations/20261226110000_gst_for_many_items.sql.
 */
export const gstSetupOn = (setting = process.env.NEXT_PUBLIC_THREADFLO_GST_SETUP) => setting === "1";
