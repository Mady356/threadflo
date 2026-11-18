'use client';
import {useState} from 'react';
import Link from 'next/link';
import {useOSStore} from '@/lib/os-store';
import {useOSAccess} from '@/components/os/useOSAccess';
import {canReadMaster} from '@/lib/threadflo/access';
import {Screen,SearchInput} from './ui';
/** Existing authorised ledger: reading it cannot create or renumber stock. */
export function StockMovementHistory(){
 const store=useOSStore(),access=useOSAccess(),[query,setQuery]=useState('');
 if(!canReadMaster(access,'products'))return <Screen title="Stock movements" back="/more"><p role="alert">You do not have permission to view stock movements.</p></Screen>;
 const rows=store.movements.filter(row=>{const product=store.products.find(p=>p.id===row.product_id);return [product?.title,product?.business_product_code,row.movement_type,row.related_document_id].join(' ').toLowerCase().includes(query.toLowerCase());}).slice(0,100);
 return <Screen title="Stock movements" back="/more"><SearchInput value={query} onChange={setQuery} placeholder="Search item or record"/><div className="tf-list">{rows.map(row=>{const product=store.products.find(p=>p.id===row.product_id);return <article className="tf-row" key={row.id}><div className="tf-grow"><Link href={`/more/products/${row.product_id}`}>{product?.title||'Item'}</Link><small className="tf-meta">{row.movement_type} · {row.quantity} {row.unit||'units'}</small><small className="tf-meta">{store.locations.find(l=>l.id===row.from_location_id)?.name||'External'} → {store.locations.find(l=>l.id===row.to_location_id)?.name||'External'}</small><small className="tf-meta">{new Date(row.created_at).toLocaleString('en-IN')}</small></div></article>;})}</div>{!rows.length?<p>No matching stock movements.</p>:null}{rows.length===100?<p>Showing 100 movements. Search to narrow the records.</p>:null}</Screen>;
}
