"use client";
import {useEffect,useRef,useState} from 'react';
import type {PlaceResult} from '@/lib/intelligence/explore';
import 'leaflet/dist/leaflet.css';
/** Tiles contain no sales/customer payload; only public city/state centroids become markers. */
export default function SalesMap({places,onSelect}:{places:PlaceResult[];onSelect:(id:string)=>void}){
 const root=useRef<HTMLDivElement>(null),select=useRef(onSelect),[failed,setFailed]=useState(false);select.current=onSelect;
 useEffect(()=>{let live=true,map:import('leaflet').Map|undefined,observer:ResizeObserver|undefined;setFailed(false);void import('leaflet').then(L=>{
  if(!live||!root.current)return;
  map=L.map(root.current,{scrollWheelZoom:false,minZoom:3,maxZoom:9,zoomControl:true,attributionControl:true,zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false}).setView([22.5,80],4);
  const tiles=L.tileLayer(process.env.NEXT_PUBLIC_INTELLIGENCE_MAP_TILES||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:9,attribution:process.env.NEXT_PUBLIC_INTELLIGENCE_MAP_ATTRIBUTION||'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',referrerPolicy:'strict-origin-when-cross-origin'}).addTo(map);
  tiles.on('tileerror',()=>{if(live)setFailed(true);});
  const points=places.filter(p=>p.level!=='unknown'&&p.lat!==null&&p.lng!==null),max=Math.max(1,...points.map(p=>p.units)),mixed=new Set(points.flatMap(p=>Object.keys(p.quantities))).size>1;
  for(const p of points){const marker=L.circleMarker([p.lat!,p.lng!],{radius:mixed?22:22+Math.sqrt(p.units/max)*8,weight:2,color:'#607FAF',fillColor:'#607FAF',fillOpacity:0.55}).addTo(map);const tooltip=document.createElement('span');tooltip.textContent=p.name;marker.bindTooltip(tooltip);marker.on('click',()=>select.current(p.id));const target=marker.getElement();if(target){target.setAttribute('role','button');target.setAttribute('tabindex','0');target.setAttribute('aria-label',`Sales in ${p.name}`);target.addEventListener('keydown',event=>{if(event instanceof KeyboardEvent&&['Enter',' '].includes(event.key)){event.preventDefault();select.current(p.id);}});}}
  if(points.length)map.fitBounds(L.latLngBounds(points.map(p=>[p.lat!,p.lng!] as [number,number])),{padding:[40,40],maxZoom:6,animate:false});
  observer=new ResizeObserver(()=>{if(live)map?.invalidateSize({animate:false});});observer.observe(root.current);
  map.on('unload',()=>observer?.disconnect());
 }).catch(()=>{if(live)setFailed(true);});return()=>{live=false;observer?.disconnect();map?.stop();map?.remove();map=undefined;};},[places]);
 return <><div className="ix-map" ref={root} aria-label="Sales locations map" role="region"/>{failed?<p className="ix-caption" role="status">Map tiles are unavailable. Recorded locations remain available in the list below.</p>:null}</>;
}
