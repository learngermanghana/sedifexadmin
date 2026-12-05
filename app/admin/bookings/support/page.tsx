import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAuthenticatedAdminSession } from '@/lib/admin-session-server';
import { adminFirestore } from '@/lib/firebase-admin';
import { safeId } from '@/lib/admin-payment-tools';
import { addBookingNote } from './actions';
import { recordAmounts,formatRecordAmount,paymentPresentation,bookingPresentation } from '@/lib/record-status';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const text=(v:unknown)=>typeof v==='string'?v:'';
export default async function BookingSupport({searchParams}:{searchParams:Promise<{store?:string;booking?:string;notice?:string}>}){
 const session=await getAuthenticatedAdminSession();if(!session||session.scope!=='platform'||!['super_admin','ops_admin','support','analyst'].includes(session.role))redirect('/admin');
 const p=await searchParams,store=safeId(p.store),booking=safeId(p.booking);
 if(!store||!booking)redirect('/admin/bookings');
 const db=adminFirestore();
 const snap=await db.collection('integrationBookings').doc(booking).get().catch(()=>null),d=snap?.data();
 if(!d||(d.storeId??d.store_id??d.merchantId)!==store)return <p>Booking unavailable for this workspace.</p>;
 const notes=await db.collection('storeSettings').doc(store).collection('adminBookingNotes').where('bookingId','==',booking).limit(200).get().catch(()=>null);
 const rows=(notes?.docs||[]).map(x=>({id:x.id,...x.data()} as Record<string,unknown>)).sort((a,b)=>((b.createdAt as {seconds?:number})?.seconds||0)-((a.createdAt as {seconds?:number})?.seconds||0));
 const amounts=recordAmounts(d),customer=d.customer&&typeof d.customer==='object'?d.customer:{};
 const email=text(d.customerEmail)||text(customer.email);
 const mail=/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(email)?'mailto:'+encodeURIComponent(email)+'?subject='+encodeURIComponent('Your booking '+booking):'';
 const canWrite=['super_admin','ops_admin','support'].includes(session.role);
 return <div className="space-y-5"><Link className="text-sm text-indigo-700" href={'/admin/bookings?view=all&store='+encodeURIComponent(store)}>Back to workspace bookings</Link>
 <section className="rounded-xl border bg-white p-4 space-y-2"><h2 className="font-bold">{text(d.serviceName)||text(d.itemName)||'Booking'} · {booking}</h2><p className="text-sm">{bookingPresentation(d).label} · {paymentPresentation(d).label}</p><p className="text-sm">Outstanding: {formatRecordAmount(amounts.outstanding,amounts.currency)}</p><p className="text-sm">Schedule: {text(d.bookingDate)} {text(d.bookingTime)}</p><div className="flex flex-wrap gap-4 text-sm"><Link className="text-indigo-700" href={'/admin/payments?store='+encodeURIComponent(store)+'&q='+encodeURIComponent(booking)}>Payment history</Link>{mail&&<a href={mail} className="text-indigo-700">Draft customer email</a>}<Link className="text-indigo-700" href={'/admin/stores/'+encodeURIComponent(store)}>Business contact</Link></div></section>
 <p className="text-sm text-slate-600">Internal coordination only. Record a follow-up, rescheduling request or customer contact here. The business must confirm schedule changes and issue new payment links in its authorized booking workflow.</p>
 {p.notice&&<p role="status">{p.notice==='saved'?'Note saved.':p.notice==='invalid'?'Check the note and action.':'Unable to save note.'}</p>}
 {canWrite&&<form action={addBookingNote} className="space-y-3 rounded-xl border bg-white p-4"><input type="hidden" name="store" value={store}/><input type="hidden" name="booking" value={booking}/><label className="block text-sm">Action<select name="kind" className="ml-2 rounded border p-2"><option value="follow_up">Follow-up</option><option value="customer_contact">Customer contact</option><option value="reschedule_request">Reschedule request</option><option value="payment_review">Payment review</option><option value="resolved">Resolved</option></select></label><textarea name="note" required maxLength={1000} rows={3} className="w-full rounded border p-2" placeholder="Action taken or next step"/><button className="rounded bg-slate-950 px-4 py-2 text-white text-sm">Save internal note</button></form>}
 <section className="rounded-xl border bg-white p-4"><h2 className="font-bold">Support history</h2>{!notes||rows.length===200?<p className="text-sm text-amber-700">History may be incomplete.</p>:null}{rows.map(r=><article key={text(r.id)} className="border-t py-3 text-sm"><p className="font-semibold">{text(r.kind).replaceAll('_',' ')} · {text(r.actor)}</p><p className="whitespace-pre-wrap">{text(r.note)}</p><p className="text-xs text-slate-500">{(r.createdAt as {seconds?:number})?.seconds?new Date((r.createdAt as {seconds:number}).seconds*1000).toISOString():''}</p></article>)}{notes&&!rows.length&&<p className="text-sm text-slate-500">No support notes yet.</p>}</section></div>;
}
