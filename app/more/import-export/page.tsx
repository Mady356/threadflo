import { AdminPage } from "@/components/threadflo/Admin";
export default function Page(){return <AdminPage kind="import-export" vyapar={process.env.THREADFLO_VYAPAR_IMPORT === "on"}/>}
