'use client';
import { useState } from 'react';
type ExportRow=Record<string,string|number|null>;
function cell(v:unknown){const s=String(v??'');return '"'+(/^[\s]*[=+\-@]|^[\t\r\n]/.test(s)?"'"+s:s).replaceAll('"','""')+'"';}
function download(name:string,text:string,type:string){const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export function ExportPayments({rows}:{rows:ExportRow[]}){
  return <button type="button" onClick={()=>{if(!rows.length)return;const keys=Object.keys(rows[0]);download('sedifex-payments.csv','\uFEFF'+[keys.map(cell).join(','),...rows.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\r\n'),'text/csv;charset=utf-8');}} disabled={!rows.length} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50">Export filtered CSV</button>;
}
export function PaymentRowTools({id,source,canVerify,receipt}:{id:string;source:string;canVerify:boolean;receipt?:string}){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  return <div className="mt-2 flex flex-col items-start gap-2">
    {canVerify&&<button type="button" disabled={busy} className="text-xs font-semibold text-indigo-700 disabled:opacity-50" onClick={async()=>{setBusy(true);setMessage('');try{const res=await fetch('/api/admin/payments/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,source})});const result=await res.json();setMessage(result.message||'Verification unavailable.');}catch{setMessage('Verification unavailable.');}finally{setBusy(false);}}}>{busy?'Checking…':'Verify with Paystack'}</button>}
    {message&&<p role="status" className="max-w-64 text-xs text-slate-700">{message}</p>}
    {receipt&&<button type="button" className="text-xs font-semibold text-indigo-700" onClick={()=>download('sedifex-payment-record.txt',receipt,'text/plain;charset=utf-8')}>Download payment record</button>}
  </div>;
}
