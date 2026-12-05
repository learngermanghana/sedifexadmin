import Link from 'next/link';
import { readAdminLedger } from '@/lib/admin-ledger-reader';
import ManualPaymentForm from '@/components/admin/ManualPaymentForm';
import { ExportPayments,PaymentRowTools } from '@/components/admin/PaymentRegisterTools';
import { redirect } from 'next/navigation';
import { getAuthenticatedAdminSession } from '@/lib/admin-session-server';
import { getFirebaseEnvStatus, listAllFirestoreDocuments, listFirestoreCollectionGroupDocuments } from '@/lib/firebase-admin';
import { CHANNEL_LABELS, unifyPayments, type PaymentInput, type PaymentSource, type PaymentDoc } from '@/lib/unified-payments';
import { formatRecordAmount } from '@/lib/record-status';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Params = Promise<{q?:string; store?:string; channel?:string; status?:string; page?:string; from?:string; to?:string; notice?:string}>;
const sources: {name:string; source:PaymentSource; group?:boolean}[] = [
  {name:'integrationOrders',source:'orders'}, {name:'checkoutIntents',source:'checkout'},
  {name:'integrationBookings',source:'booking'}, {name:'cashOrders',source:'cash',group:true}, {name:'sales',source:'pos'},
];
// Root collections follow all Firestore pages; group reads retain the existing safety cap.
const LIMIT = 1000;
const inputStyle = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm';
const states = ['paid','partial','pending','checkout_created','awaiting_verification','failed','refunded','cancelled','unknown'];
async function read(name:string,group=false) {
  try {
    const result = group ? await listFirestoreCollectionGroupDocuments(name,LIMIT) : await listAllFirestoreDocuments(name);
    return {docs:result.documents as PaymentDoc[], warning:(group && result.documents.length===LIMIT) ? name + ': read limit reached; results are incomplete.' : ''};
  } catch { return {docs:[] as PaymentDoc[],warning:name + ': unavailable; results are incomplete.'}; }
}
const text = (v:unknown) => typeof v==='string' ? v : '';
export default async function PaymentsPage({searchParams}:{searchParams:Params}) {
  const session=await getAuthenticatedAdminSession();
  if (!session) redirect('/admin/login');
  if (session.scope!=='platform' || !['super_admin','ops_admin','support','analyst'].includes(session.role)) redirect('/admin/stores');
  if (!getFirebaseEnvStatus().ready) return <p role="alert">Firebase is not configured. Payment records cannot be loaded.</p>;
  const params=await searchParams;
  const [data,stores,settings] = await Promise.all([Promise.all(sources.map(s=>read(s.name,s.group))),read('stores'),read('storeSettings')]);
  const inputs:PaymentInput[]=data.flatMap((r,i)=>r.docs.map(doc=>({source:sources[i].source,doc})));
  const names=new Map([...settings.docs,...stores.docs].map(d=>[text(d.id),text(d.displayName)||text(d.storeName)||text(d.businessName)||text(d.name)||text(d.id)]));
  const manual=await readAdminLedger(Array.from(names.keys()));
  inputs.push(...manual.docs.map(doc=>({source:'admin_manual' as const,doc})));
  const rows=unifyPayments(inputs).filter(r=>r.purpose!=='subscription');
  const canWrite=['super_admin','ops_admin'].includes(session.role);
  const storeIds=[...new Set([...names.keys(),...rows.map(r=>r.storeId)].filter(Boolean))].sort();
  const warnings=[...data.map(d=>d.warning),stores.warning,settings.warning,manual.warning].filter(Boolean);
  const q=(params.q||'').trim().toLowerCase();
  const from=params.from ? Date.parse(params.from+'T00:00:00Z') : NaN;
  const to=params.to ? Date.parse(params.to+'T23:59:59.999Z') : NaN;
  const filtered=rows.filter(r=>(!params.store||r.storeId===params.store)&&(!params.channel||r.channel===params.channel)&&(!params.status||r.state===params.status)&&(!Number.isFinite(from)||r.time>=from)&&(!Number.isFinite(to)||(r.time>0&&r.time<=to))&&(!q||[r.reference,r.bookingId,r.customer,r.contact,r.item,r.storeId,r.storeName,names.get(r.storeId)].join(' ').toLowerCase().includes(q)));
  const pages=Math.max(1,Math.ceil(filtered.length/50));
  const page=Math.min(pages,Math.max(1,Math.floor(Number(params.page)||1)));
  const href=(n:number)=>'/admin/payments?'+new URLSearchParams({q:params.q||'',store:params.store||'',channel:params.channel||'',status:params.status||'',from:params.from||'',to:params.to||'',page:String(n)});
  const totals=(list:typeof filtered,field:'received'|'outstanding')=>{const by=new Map<string,number>();for(const r of list){const v=r[field];if(v!==null)by.set(r.currency,(by.get(r.currency)||0)+v);}return [...by].map(([c,v])=>formatRecordAmount(v,c)).join(' · ')||'Not recorded';};
  const exportRows=filtered.map(r=>({store:names.get(r.storeId)||r.storeId,reference:r.reference,channel:CHANNEL_LABELS[r.channel],source:r.source,status:r.status,currency:r.currency,amount:r.total,received:r.received,bookingBalance:r.outstanding,evidence:r.evidence,recordedBy:r.recordedBy,receivedOn:r.receivedOn,note:r.note,updated:r.time?new Date(r.time).toISOString():''}));
  const notices:Record<string,string>={recorded:'Manual receipt recorded.',duplicate:'This reference is already recorded for the business.',invalid:'Check all required fields and confirmation.',unknown_store:'Business not found.',failed:'Could not save the receipt.'};
  return <div className="space-y-5">
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-xl font-bold text-slate-950">All Sedifex payments</h2>
      <p className="mt-2 text-sm text-slate-600">Track website payments, booking balances, pay.sedifex.com Quick Pay, manual cash and POS records. Review payments and record external receipts without changing booking or payout states.</p>
      <p className="mt-2 text-sm text-slate-600">Booking summaries and admin receipt records may overlap individual payment attempts. Do not add their amounts together. Recorded cash and POS are not Paystack-verified funds or Sedifex revenue.</p>
      <div className="mt-4 flex flex-wrap gap-4 text-sm"><Link href="/admin/bookings" className="font-semibold text-indigo-700">Manage bookings</Link><Link href="/admin/platform-activity" className="font-semibold text-indigo-700">Transaction activity</Link></div>
    </section>
    {params.notice&&notices[params.notice]&&<p role="status" className="rounded-xl border bg-white p-3 text-sm">{notices[params.notice]}</p>}
    {canWrite&&<ManualPaymentForm stores={Array.from(names,([id,name])=>({id,name}))} storeId={params.store}/>}
    <div className="flex flex-wrap items-center gap-3"><ExportPayments rows={exportRows}/><Link href="/admin/subscriptions" className="text-sm font-semibold text-indigo-700">Sedifex subscriptions (separate revenue)</Link></div>
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[['Online recorded receipts',totals(filtered.filter(r=>r.source!=='booking'&&!r.storeOnly&&r.state==='paid'&&r.provider.toLowerCase()==='paystack'),'received')],['External / POS recorded',totals(filtered.filter(r=>r.source!=='booking'&&r.source!=='admin_manual'&&r.storeOnly&&r.state==='paid'),'received')],['Admin receipt records (separate)',totals(filtered.filter(r=>r.source==='admin_manual'&&r.state==='paid'),'received')],['Booking balances',totals(filtered.filter(r=>r.source==='booking'&&!['cancelled','refunded'].includes(r.state)),'outstanding')],['Failed records',String(filtered.filter(r=>r.state==='failed').length)]].map(([label,value])=><div key={label} className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-600">{label}</p><p className="mt-2 text-lg font-bold">{value}</p></div>)}</section>
    {warnings.length>0&&<div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><strong>Partial coverage:</strong> {warnings.join(' ')}</div>}
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {[[ 'Matching records',filtered.length],['Paid / recorded',filtered.filter(r=>r.state==='paid').length],['Partial payments',filtered.filter(r=>r.state==='partial').length],['Pending / needs review',filtered.filter(r=>['pending','checkout_created','awaiting_verification','unknown','failed'].includes(r.state)).length]].map(([label,value])=><div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-600">{label}</p><p className="mt-2 text-2xl font-bold">{value}</p></div>)}
    </section>
    <form action="/admin/payments" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="flex flex-col gap-1 text-sm">Search<input className={inputStyle} name="q" defaultValue={params.q} placeholder="Reference, customer, item"/></label>
      <label className="flex flex-col gap-1 text-sm">Store<select className={inputStyle} name="store" defaultValue={params.store||''}><option value="">All stores</option>{storeIds.map(id=><option key={id} value={id}>{names.get(id)||id}</option>)}</select></label>
      <label className="flex flex-col gap-1 text-sm">Channel<select className={inputStyle} name="channel" defaultValue={params.channel||''}><option value="">All channels</option>{Object.entries(CHANNEL_LABELS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label className="flex flex-col gap-1 text-sm">Status<select className={inputStyle} name="status" defaultValue={params.status||''}><option value="">All statuses</option>{states.map(s=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</select></label>
      <label className="flex flex-col gap-1 text-sm">Updated from (UTC)<input className={inputStyle} name="from" type="date" defaultValue={params.from}/></label>
      <label className="flex flex-col gap-1 text-sm">Updated to (UTC)<input className={inputStyle} name="to" type="date" defaultValue={params.to}/></label>
      <div className="flex items-end gap-3"><button className="rounded-xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white">Apply filters</button><Link href="/admin/payments" className="py-2 text-sm text-indigo-700">Reset / refresh</Link></div>
    </form>
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-600"><tr>{['Updated (UTC)','Store / customer','Source / reference','Status / evidence','Amount','Received','Booking balance'].map(h=><th key={h} className="whitespace-nowrap p-3">{h}</th>)}</tr></thead><tbody className="divide-y divide-slate-100">
      {filtered.slice((page-1)*50,page*50).map(r=><tr key={r.source+':'+r.key} className="align-top">
        <td className="whitespace-nowrap p-3">{r.time?new Date(r.time).toISOString().slice(0,16).replace('T',' '):'Unknown'}</td>
        <td className="p-3"><div className="font-semibold">{names.get(r.storeId)||r.storeName||r.storeId||'Unknown store'}</div><div>{r.customer||'—'}</div><div className="break-all text-xs text-slate-500">{r.contact}</div></td>
        <td className="p-3"><div className="font-semibold">{CHANNEL_LABELS[r.channel]}{r.source==='booking'?' · summary':''}</div><div className="break-all text-xs">{r.reference||'—'}</div><div className="text-xs text-slate-500">{r.item} {r.method}</div>{r.bookingId&&<Link className="text-xs text-indigo-700" href={'/admin/bookings?view=all&store='+encodeURIComponent(r.storeId)+'&q='+encodeURIComponent(r.bookingId)}>Booking details</Link>}</td>
        <td className="p-3"><span className={'rounded-full px-2 py-1 text-xs font-semibold '+(r.tone==='success'?'bg-emerald-100 text-emerald-800':r.tone==='danger'?'bg-red-100 text-red-800':'bg-amber-100 text-amber-900')}>{r.status}</span><p className="mt-2 text-xs text-slate-500">{r.evidence}</p>{r.note&&<p className="text-xs text-slate-500">Evidence note: {r.note}</p>}{r.recordedBy&&<p className="text-xs text-slate-500">Recorded by {r.recordedBy} · {r.receivedOn}</p>}<PaymentRowTools id={r.id} source={r.source} canVerify={canWrite&&!r.storeOnly&&r.provider.toLowerCase()==='paystack'&&['orders','checkout'].includes(r.source)} receipt={r.state==='paid'&&r.source!=='booking'?['SEDIFEX — PAYMENT RECORD (not an independent proof of payment)', 'Business: '+(names.get(r.storeId)||r.storeId),'Reference: '+r.reference,'Amount: '+formatRecordAmount(r.received,r.currency),'Status: '+r.status,'Evidence: '+r.evidence,'Recorded by: '+(r.recordedBy||'Source system'),'Date received: '+(r.receivedOn||'Not separately recorded')].join('\n'):undefined}/></td>
        <td className="whitespace-nowrap p-3">{formatRecordAmount(r.total,r.currency)}</td><td className="whitespace-nowrap p-3">{formatRecordAmount(r.received,r.currency)}</td><td className="whitespace-nowrap p-3">{r.source==='booking'?formatRecordAmount(r.outstanding,r.currency):'—'}</td>
      </tr>)}
      {!filtered.length&&<tr><td colSpan={7} className="p-8 text-center text-slate-500">No matching records in the loaded sources.</td></tr>}
      </tbody></table></div>
      <div className="flex items-center justify-between border-t border-slate-200 p-4 text-sm"><span>Page {page} of {pages} · {filtered.length} matching records</span><div className="flex gap-4">{page>1&&<Link href={href(page-1)} className="text-indigo-700">Previous</Link>}{page<pages&&<Link href={href(page+1)} className="text-indigo-700">Next</Link>}</div></div>
    </section>
  </div>;
}
