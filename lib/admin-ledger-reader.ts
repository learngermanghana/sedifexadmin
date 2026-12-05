import { listAllFirestoreDocuments } from '@/lib/firebase-admin';
import type { PaymentDoc } from '@/lib/unified-payments';
import { safeId } from '@/lib/admin-payment-tools';
export async function readAdminLedger(storeIds:string[]) {
 const results=await Promise.all([...new Set(storeIds)].filter(id=>safeId(id)).map(async id=>{
   try {
     const r=await listAllFirestoreDocuments('storeSettings/'+id+'/adminPaymentRecords');
     return {docs:(r.documents as PaymentDoc[]).filter(d=>d.storeId===id),warning:''};
   }catch{return {docs:[] as PaymentDoc[],warning:'Admin receipt ledger unavailable for '+id+'.'};}
 }));
 return {docs:results.flatMap(r=>r.docs),warning:results.map(r=>r.warning).filter(Boolean).join(' ')};
}
