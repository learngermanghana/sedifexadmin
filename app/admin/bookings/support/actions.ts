'use server';
import { redirect } from 'next/navigation';
import { FieldValue } from 'firebase-admin/firestore';
import { adminFirestore } from '@/lib/firebase-admin';
import { getAuthenticatedAdminSession } from '@/lib/admin-session-server';
import { safeId } from '@/lib/admin-payment-tools';
export async function addBookingNote(form:FormData){
 const s=await getAuthenticatedAdminSession();
 if(!s||s.scope!=='platform'||!['super_admin','ops_admin','support'].includes(s.role))redirect('/admin');
 const store=safeId(form.get('store')),booking=safeId(form.get('booking'));
 const note=String(form.get('note')||'').trim(),kind=String(form.get('kind')||'');
 const back='/admin/bookings/support?'+new URLSearchParams({store,booking});
 if(!store||!booking||!note||note.length>1000||!['follow_up','customer_contact','reschedule_request','payment_review','resolved'].includes(kind))redirect(back+'&notice=invalid');
 let status='saved';
 try{
  const db=adminFirestore();
  const ref=db.collection('integrationBookings').doc(booking);
  const dest=db.collection('storeSettings').doc(store).collection('adminBookingNotes').doc();
  await db.runTransaction(async tx=>{
    const snap=await tx.get(ref);const data=snap.data();
    if(!data||(data.storeId??data.store_id??data.merchantId)!==store){status='not_found';return;}
    tx.create(dest,{bookingId:booking,storeId:store,kind,note,actor:s.email,actorRole:s.role,createdAt:FieldValue.serverTimestamp()});
  });
 }catch{status='failed';}
 redirect(back+'&notice='+status);
}
