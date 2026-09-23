import { AdminPage } from "@/components/threadflo/Admin";
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <AdminPage kind="locations" id={id}/>}
