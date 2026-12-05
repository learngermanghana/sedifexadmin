import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAuthenticatedAdminSession } from '@/lib/admin-session-server';
import { listAllFirestoreDocuments,listFirestoreCollectionGroupDocuments } from '@/lib/firebase-admin';
import ManualPaymentForm from '@/components/admin/ManualPaymentForm';
import { ExportPayments } from '@/components/admin/PaymentRegisterTools';
import { formatRecordAmount } from '@/lib/record-status';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const obj=(v:unknown)=>v&&typeof v==='object'?v as Record<string,unknown>:{};
const str=(...v:unknown[])=>v.find(x=>typeof x==='string'&&x.trim()) as string|undefined||'';
function date(v:unknown){const s=obj(v);const n=typeof v==='number'?v:typeof v==='string'?Date.parse(v):typeof s.seconds==='number'?s.seconds*1000:typeof s._seconds==='number'?s._seconds*1000:NaN;return Number.isFinite(n)&&Math.abs(n)<8.64e15?new Date(n).toISOString().slice(0,10):'';}
export default async function Subscriptions({searchParams}:{searchParams:Promise<{store?:string;notice?:string}>}){
 const session=await getAuthenticatedAdminSession();if(!session||session.scope!=='platform'||!['super_admin','ops_admin','support','analyst'].includes(session.role))redirect('/admin');
 const p=await searchParams;const canWrite=['super_admin','ops_admin'].includes(session.role);
 const [a,b,c]=await Promise.all([listAllFirestoreDocuments('stores').catch(()=>null),listAllFirestoreDocuments('storeSettings').catch(()=>null),listFirestoreCollectionGroupDocuments('adminPaymentRecords',1000).catch(()=>null)]);
 const map=new Map<string,Record<string,unknown>>();for(const d of [...(b?.documents||[]),...(a?.documents||[])]){const id=str(d.id);if(id)map.set(id,{...map.get(id),...d});}
 const stores=Array.from(map,([id,d])=>({id,name:str(d.displayName,d.storeName,d.businessName,d.name)||id}));
 const selected=stores.filter(s=>!p.store||s.id===p.store);
 const receipts=(c?.documents||[]).filter(d=>d.purpose==='subscription'&&(!p.store||d.storeId===p.store));
 const notices:Record<string,string>={recorded:'Subscription receipt recorded; entitlement unchanged.',duplicate:'Reference already recorded.',invalid:'Check the form.',unknown_store:'Business not found.',failed:'Could not record receipt.'};
 const today=new Date().toISOString().slice(0,10);
 return <div className="space-y-5"><p className="rounded-xl border bg-white p-4 text-sm">Sedifex subscription revenue is separate from merchant collections. Existing billing data is shown as recorded; a manual receipt does not extend or activate a plan automatically.</p>
 {(!a||!b||!c||c.documents.length===1000)&&<p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm">Some data is unavailable or capped; this is not a complete revenue statement.</p>}
 {p.notice&&notices[p.notice]&&<p role="status">{notices[p.notice]}</p>}
 <form className="flex gap-3" action="/admin/subscriptions"><select name="store" defaultValue={p.store||''} className="rounded-lg border bg-white p-2"><option value="">All businesses</option>{stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><button className="rounded-lg bg-slate-950 px-3 text-white">Filter</button></form>
 {canWrite&&<ManualPaymentForm stores={stores} storeId={p.store} purpose="subscription"/>}
 <section className="overflow-x-auto rounded-2xl border bg-white p-4"><h2 className="mb-3 font-bold">Plans and renewal dates</h2><table className="w-full text-left text-sm"><thead><tr>{['Business','Plan','Billing status','Renewal / contract end','Recorded billing balance'].map(v=><th className="p-2" key={v}>{v}</th>)}</tr></thead><tbody>{selected.map(s=>{const d=map.get(s.id)||{},billing=obj(d.billing),sub=obj(d.subscription);const end=date(billing.currentPeriodEnd??billing.contractEnd??d.contractEnd??sub.currentPeriodEnd);const raw=billing.amountOutstanding??billing.outstandingBalance??sub.amountOutstanding;const amount=typeof raw==='number'&&Number.isFinite(raw)&&raw>=0?raw:null;return <tr key={s.id} className="border-t"><td className="p-2"><Link className="text-indigo-700" href={'/admin/stores/'+encodeURIComponent(s.id)}>{s.name}</Link></td><td className="p-2">{str(billing.planKey,sub.planKey,d.plan)||'Not recorded'}</td><td className="p-2">{str(billing.status,sub.status)||'Not recorded'}</td><td className="p-2">{end||'Not recorded'} {end&&end<today?' · past date':''}</td><td className="p-2">{formatRecordAmount(amount,str(billing.currency,sub.currency)||'GHS')}</td></tr>})}</tbody></table></section>
 <section className="overflow-x-auto rounded-2xl border bg-white p-4"><div className="mb-3 flex flex-wrap justify-between gap-2"><h2 className="font-bold">Manually recorded subscription receipts</h2><ExportPayments rows={receipts.map(d=>({store:str(d.storeId),reference:str(d.reference),amount:typeof d.amount==='number'?d.amount:null,currency:str(d.currency),receivedOn:str(d.receivedOn),recordedBy:str(d.recordedBy)}))}/></div><table className="w-full text-left text-sm"><thead><tr>{['Business','Reference','Amount','Received on','Recorded by'].map(v=><th className="p-2" key={v}>{v}</th>)}</tr></thead><tbody>{receipts.map(d=><tr key={str(d.path,d.id)} className="border-t"><td className="p-2">{stores.find(s=>s.id===d.storeId)?.name||str(d.storeId)}</td><td className="p-2">{str(d.reference)}</td><td className="p-2">{formatRecordAmount(typeof d.amount==='number'?d.amount:null,str(d.currency)||'GHS')}</td><td className="p-2">{str(d.receivedOn)}</td><td className="p-2">{str(d.recordedBy)}</td></tr>)}</tbody></table>{!receipts.length&&<p className="p-3 text-sm text-slate-500">No manual subscription receipts in loaded records.</p>}</section></div>;
}
