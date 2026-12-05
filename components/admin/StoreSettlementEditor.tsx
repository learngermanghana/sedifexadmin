'use client';
import { useState } from 'react';
import { SectionCard } from './ui';
type Snapshot={codes:string[];revision:string;providerConfigured:boolean;restricted:boolean;legacySync:boolean;status:string;accountName:string;last4:string;bank:string;commission:number|null;live?:{code:string;accountName:string;last4:string|null;bank:string;verified:boolean;commission:number|null}};
const field='w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900';
const button='rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold disabled:opacity-50';
export default function StoreSettlementEditor({storeId,canEdit}:{storeId:string;canEdit:boolean}){
  const [data,setData]=useState<Snapshot|null>(null),[code,setCode]=useState(''),[bank,setBank]=useState(''),[accountNumber,setAccountNumber]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(false);
  async function request(action:string){
    if(busy)return;setBusy(true);setMessage('');setError(false);
    try{
      const res=await fetch('/api/admin/stores/settlement',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({storeId,action,code,revision:data?.revision,reason,confirm:confirmed,...(action==='edit'?{bank,accountNumber}:{})})});
      const result=await res.json();
      if(!res.ok||!result.ok)throw new Error(result.message||'Unable to complete operation.');
      if(action==='inspect'||action==='verify'){
        setData(result);setCode(result.live?.code||result.codes[0]||code);setConfirmed(false);
        setMessage(action==='verify'?'Live ownership and active GHS subaccount confirmed.':'Saved payout configuration loaded.');
      }else{
        setMessage(result.message);setData(null);setBank('');setAccountNumber('');setReason('');setConfirmed(false);
      }
    }catch(e){setError(true);setMessage(e instanceof Error?e.message:'Operation failed.');setData(old=>old?{...old,live:undefined}:null);}
    finally{setBusy(false);}
  }
  const editable=Boolean(canEdit&&data?.live&&!data.restricted&&!data.legacySync&&data.providerConfigured);
  return <div id="settlement" className="scroll-mt-6"><SectionCard title="Payment routing and payout account">
    <div className="space-y-4">
      <p className="text-sm text-slate-600">Inspect and repair this business’s Paystack settlement route. Changes apply to future checkouts, not existing payment or payout confirmations.</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={()=>void request('inspect')}>{busy?'Working…':data?'Refresh saved setup':'Load settlement setup'}</button></div>
      {data&&<>
        <dl className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-slate-500">Saved routing status</dt><dd className="font-semibold">{data.status}</dd></div>
          <div><dt className="text-slate-500">Linked subaccounts</dt><dd className="break-all font-semibold">{data.codes.join(', ')||'None saved'}</dd></div>
          <div><dt className="text-slate-500">Saved account</dt><dd className="font-semibold">{data.accountName||'Not set'} {data.last4&&'•••• '+data.last4}</dd></div>
          <div><dt className="text-slate-500">Settlement bank</dt><dd>{data.bank||'Not set'}</dd></div>
          <div><dt className="text-slate-500">Commission</dt><dd>{data.commission==null?'Not set':data.commission+'%'}</dd></div>
          <div><dt className="text-slate-500">Provider connection</dt><dd>{data.providerConfigured?'Key configured; verify below':'Missing server configuration'}</dd></div>
        </dl>
        {data.restricted&&<p role="alert" className="text-sm text-red-700">This merchant or route is restricted. Editing is blocked.</p>}
        {data.legacySync&&<p role="alert" className="text-sm text-amber-800">Legacy automatic bank synchronization is configured. Reconcile it using the merchant payout setup before admin edits.</p>}
        <label className="block text-sm font-semibold">Existing Paystack subaccount code<input className={field+' mt-1'} value={code} onChange={e=>{setCode(e.target.value);setData({...data,live:undefined});setConfirmed(false);}} placeholder="ACCT_…" disabled={busy}/></label>
        <button className={button} type="button" disabled={busy||!code||!data.providerConfigured} onClick={()=>void request('verify')}>Verify live Paystack account</button>
        {data.live&&<div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm"><strong>Verified store ownership · Active GHS account</strong><p>{data.live.accountName||'Account name unavailable'} {data.live.last4&&'•••• '+data.live.last4}</p><p>{data.live.bank||'Bank not returned'} · Commission {data.live.commission??'Unknown'}%</p><p>Provider verification flag: {data.live.verified?'Yes':'Not confirmed'}</p></div>}
        {editable&&<div className="space-y-4 border-t border-slate-200 pt-4">
          <h3 className="font-semibold">Edit settlement</h3>
          <p className="text-sm text-slate-600">Repair missing or stale routing without changing bank details, or update the existing Paystack payout account. Use the merchant’s authorized bank or MoMo details only.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">New bank / MoMo routing code<input className={field+' mt-1'} value={bank} onChange={e=>{setBank(e.target.value);setConfirmed(false);}} autoComplete="off" maxLength={30}/></label>
            <label className="text-sm font-semibold">New account / wallet number<input className={field+' mt-1'} type="password" inputMode="numeric" autoComplete="off" maxLength={20} value={accountNumber} onChange={e=>{setAccountNumber(e.target.value);setConfirmed(false);}}/></label>
          </div>
          <label className="block text-sm font-semibold">Reason for change<textarea className={field+' mt-1'} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}} maxLength={300} placeholder="Merchant-authorized correction…"/></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm the verified business and authorize this settlement change.</label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={busy||!confirmed||reason.trim().length<8||Boolean(bank||accountNumber)} onClick={()=>void request('repair')}>Repair checkout routing only</button>
            <button type="button" className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50" disabled={busy||!confirmed||reason.trim().length<8||!bank||!/^\d{8,20}$/.test(accountNumber)} onClick={()=>void request('edit')}>Update Paystack payout account</button>
          </div>
        </div>}
        {!canEdit&&<p className="text-sm text-slate-500">Only a platform super admin can edit settlement routing.</p>}
      </>}
      {message&&<p role={error?'alert':'status'} className={error?'text-sm text-red-700':'text-sm text-emerald-800'}>{message}</p>}
    </div>
  </SectionCard></div>
}
