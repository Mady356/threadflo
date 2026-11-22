'use client';
import {useEffect,useState} from 'react';
import {ChevronRight} from 'lucide-react';
import {Sheet,Button} from '../ui';
import {stagePiece,type RetailPiece} from '@/lib/threadflo/retail-workflow';
import type {VoucherLine} from '@/lib/threadflo/voucher-config';
import {ColourChoices} from './ColourChoices';
export function PiecePicker({line,entity,location,existing,initialPiece,onSelect,onClose,onScan}:{line:VoucherLine;entity:string;location:string;existing:VoucherLine[];initialPiece?:RetailPiece;onSelect:(line:VoucherLine)=>void;onClose:()=>void;onScan?:()=>void}){
 const [pieces,setPieces]=useState<RetailPiece[]>([]),[selected,setSelected]=useState<RetailPiece|null>(initialPiece||null),[loading,setLoading]=useState(!initialPiece),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[more,setMore]=useState(false);
 const [attachedCode,setAttachedCode]=useState(initialPiece?.barcode||'');
 useEffect(()=>{let live=true;setLoading(true);void fetch(`/api/sales/pieces?entity=${entity}&location=${location}&product=${line.pid}`,{cache:'no-store'}).then(async r=>{const b=await r.json();if(!r.ok)throw Error(b.error||'Could not load pieces.');if(live){setPieces(b.pieces||[]);setMore(Boolean(b.hasMore));setError('');}}).catch(e=>{if(live)setError(e.message);}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[entity,location,line.pid,attempt]);
 function choose(piece:RetailPiece,colour?:string){try{if(piece.serialized&&attachedCode.trim()!==piece.barcode)throw Error('Scan or enter the code from the label attached to the actual garment.');if(Number(line.qty)>piece.quantity&&!piece.serialized)throw Error('This lot has less stock. Adjust the cart quantity or choose another lot.');onSelect(stagePiece(line,piece,existing.filter(l=>l.id!==line.id),colour));}catch(e){setError(e instanceof Error?e.message:'Select the exact piece.');}}
 return <Sheet title={selected?.serialized&&!selected.colour?'Choose colour':'Select piece or lot'} onClose={onClose}><div className="retail-form"><strong>{line.name}</strong>
 {error?<p role="alert" className="retail-error">{error}<Button onClick={()=>setAttempt(n=>n+1)}>Check availability</Button></p>:null}
 {selected?.serialized&&!selected.colour?<><small className="retail-muted">{selected.barcode}</small><ColourChoices product={line.pid} entity={entity} select={colour=>choose(selected,colour)}/><Button onClick={()=>setSelected(null)}>Choose another piece</Button></>:<>
 {loading?<p role="status">Checking pieces…</p>:null}
 {onScan?<Button onClick={onScan}>Scan exact barcode</Button>:null}<label>Code on the attached garment label<input aria-label="Attached garment label code" value={attachedCode} onChange={e=>setAttachedCode(e.target.value)}/></label>{more?<p className="retail-muted">Showing the first 100 pieces. Scan a barcode to choose another.</p>:null}
 {!loading&&!pieces.length&&!error?<p>No saleable pieces at this location.</p>:null}
 {pieces.map(piece=><button className="retail-row" key={piece.id} disabled={existing.some(l=>l.id!==line.id&&piece.serialized&&(l.stockId===piece.id||l.stockBarcode===piece.barcode))} onClick={()=>{if(piece.serialized&&attachedCode.trim()!==piece.barcode){setError('Scan or enter the code from the label attached to the actual garment.');return;}if(piece.serialized&&!piece.colour)setSelected(piece);else choose(piece);}}><span><strong>{piece.barcode||`Lot · ${piece.id.slice(-8)}`}</strong><small>{piece.colour||`${piece.quantity} ${piece.unit}`}</small></span><ChevronRight size={18}/></button>)}
 </>}
 </div></Sheet>;
}
