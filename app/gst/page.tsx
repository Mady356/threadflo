import { redirect } from "next/navigation";

export default function GstRedirect() {
  redirect("/accounting?tab=gst");
}
