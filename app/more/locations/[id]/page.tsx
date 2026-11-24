import {Godowns} from '@/components/threadflo/Godowns';
export default async function Page({params}:{params:Promise<{id:string}>}){const {id}=await params;return <Godowns initialLocationId={id}/>;}
