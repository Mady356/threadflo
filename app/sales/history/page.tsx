import {SalesHome} from '@/components/threadflo/sales/SalesHome';
import {SalesInvoices} from '@/components/threadflo/SalesInvoices';
export default async function Page({searchParams}:{searchParams:Promise<{issued?:string}>}){const params=await searchParams;return params.issued==='1'?<SalesInvoices/>:<SalesHome/>;}
