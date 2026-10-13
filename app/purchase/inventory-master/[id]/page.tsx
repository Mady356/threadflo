import {ColourInventoryItem} from '@/components/threadflo/ColourInventory';
export default async function Page({params}:{params:Promise<{id:string}>}){return <ColourInventoryItem id={(await params).id}/>;}
