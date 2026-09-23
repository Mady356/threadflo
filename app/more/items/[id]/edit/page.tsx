import { ItemEditor } from "@/components/threadflo/Masters";
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <ItemEditor id={id}/>}
