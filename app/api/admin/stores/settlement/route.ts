import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { authorizeAdminRequest } from '@/lib/admin-api-auth';
import { adminFirestore } from '@/lib/firebase-admin';
import { codes, fingerprint, legacySync, maskedAccount, providerMatches, record, restricted, str, validCode } from '@/lib/store-settlement';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(body:Record<string,unknown>,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
const fail=(message:string,status=400)=>reply({ok:false,message},status);
async function provider(code:string,secret:string,method='GET',body?:Record<string,unknown>){
  const res=await fetch('https://api.paystack.co/subaccount/'+encodeURIComponent(code),{method,headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(12000)});
  const payload=await res.json().catch(()=>null);
  return {ok:res.ok&&payload?.status===true,status:res.status,data:record(payload?.data)};
}
export async function POST(req:Request){
  const session=await authorizeAdminRequest(req,{roles:['super_admin','ops_admin'],scopes:['platform']});
  if(!session||req.headers.get('origin')!==new URL(req.url).origin)return fail('Not authorized.',403);
  const body=record(await req.json().catch(()=>null)),storeId=str(body.storeId),action=str(body.action);
  if(!/^[A-Za-z0-9_-]{1,180}$/.test(storeId)||!['inspect','verify','repair','edit'].includes(action))return fail('Invalid store or action.');
  if(['repair','edit'].includes(action)&&session.role!=='super_admin')return fail('Only a platform super admin may change payout routing.',403);
  let providerUpdated=false;
  try{
    const db=adminFirestore();
    const refs=[db.doc('stores/'+storeId),db.doc('storeSettings/'+storeId),db.doc('paystackSubaccounts/'+storeId)] as const;
    const snaps=await db.getAll(...refs);
    if(!snaps[0].exists)return fail('Store does not exist.',404);
    const [store,settings,dedicated]=snaps.map(s=>record(s.data()));
    const versions=snaps.map(s=>s.updateTime?.toDate().toISOString()??'missing');
    const revision=fingerprint(store,settings,dedicated,versions);
    const known=codes(store,settings,dedicated);
    const secret=process.env.PAYSTACK_SECRET_KEY?.trim();
    const blocked=restricted(store,settings,dedicated);
    const summary={codes:known,revision,providerConfigured:Boolean(secret),restricted:blocked,legacySync:legacySync(store),status:str(record(store.paymentRouting).status)||'Not set',accountName:str(dedicated.accountName),last4:str(dedicated.accountNumberLast4),bank:str(dedicated.settlementBank),commission:typeof dedicated.percentageCharge==='number'?dedicated.percentageCharge:null};
    if(action==='inspect')return reply({ok:true,...summary});
    const code=str(body.code)||known[0]||'';
    if(!validCode(code))return fail('Enter a valid Paystack subaccount code.');
    if(known.length>1||known.some(c=>c!==code))return fail('Conflicting stored subaccounts. Reconcile ownership in Paystack before making changes.',409);
    if(dedicated.storeId&&dedicated.storeId!==storeId)return fail('Stored merchant identity conflicts.',409);
    if(!secret)return fail('PAYSTACK_SECRET_KEY is not configured on the admin server.',503);
    const live=await provider(code,secret);
    if(!live.ok)return fail('Paystack subaccount lookup failed (HTTP '+live.status+'). Check the configured integration.',502);
    if(!providerMatches(live.data,storeId,code))return fail('Paystack did not confirm this active GHS subaccount belongs to this Sedifex store. No changes made.',409);
    const liveSummary={code,accountName:str(live.data.account_name),last4:maskedAccount(live.data),bank:str(live.data.settlement_bank),active:true,verified:live.data.is_verified===true,commission:typeof live.data.percentage_charge==='number'?live.data.percentage_charge:null};
    if(action==='verify')return reply({ok:true,...summary,live:liveSummary});
    if(blocked)return fail('This merchant or route is explicitly restricted. No changes made.',409);
    if(legacySync(store))return fail('Legacy automatic bank synchronization is configured. Use the existing merchant payout setup until that legacy configuration is reconciled.',409);
    if(body.confirm!==true||body.revision!==revision)return fail('Verify current details and confirm before saving. Reload if the setup changed.',409);
    const reason=str(body.reason);
    if(reason.length<8||reason.length>300||/\d{8,}/.test(reason))return fail('Enter a change reason (8–300 characters), without account numbers.');
    let account=live.data;
    if(action==='edit'){
      const bank=str(body.bank),number=str(body.accountNumber);
      if(!/^[A-Za-z0-9_-]{1,30}$/.test(bank)||!/^\d{8,20}$/.test(number))return fail('Enter a valid bank or MoMo routing code and account number.');
      // Do not change ownership, subaccount code or commission.
      const changed=await provider(code,secret,'PUT',{settlement_bank:bank,account_number:number});
      if(!changed.ok)return fail('Paystack rejected the payout update (HTTP '+changed.status+'). No local routing was changed.',502);
      providerUpdated=true;
      const refreshed=await provider(code,secret);
      if(!refreshed.ok||!providerMatches(refreshed.data,storeId,code)||String(refreshed.data.account_number??'')!==number)return fail('Paystack update may have succeeded. Verify the account in Paystack before retrying; local routing was not changed.',409);
      account=refreshed.data;
    }
    const commission=account.percentage_charge;
    if(typeof commission!=='number'||!Number.isFinite(commission)||commission<0||commission>100)return fail('Paystack did not return a valid commission. Review before syncing.',409);
    const last4=maskedAccount(account);
    const patch={provider:'paystack',settlementMode:'subaccount',paystackSubaccountCode:code,subaccountCode:code,status:'active',active:true,percentageCharge:commission,commissionControlledBy:'sedifex',accountName:str(account.account_name)||null,accountNumberLast4:last4,settlementBank:str(account.settlement_bank)||null,updatedAt:FieldValue.serverTimestamp()};
    await db.runTransaction(async tx=>{
      const current=await tx.getAll(...refs);
      if(current.some((s,i)=>s.updateTime&&snaps[i].updateTime ? !s.updateTime.isEqual(snaps[i].updateTime!) : Boolean(s.updateTime||snaps[i].updateTime)))throw new Error('concurrent-change');
      tx.set(refs[0],{paymentRouting:patch,paystackSubaccountCode:code},{merge:true});
      tx.set(refs[1],{paymentRouting:patch,paystackSubaccountCode:code},{merge:true});
      tx.set(refs[2],{storeId,provider:'paystack',status:'active',subaccountCode:code,active:true,currency:'GHS',isVerified:account.is_verified===true,percentageCharge:commission,commissionControlledBy:'sedifex',accountName:patch.accountName,accountNumberLast4:last4,settlementBank:patch.settlementBank,updatedAt:FieldValue.serverTimestamp()},{merge:true});
      tx.set(db.collection('adminAuditLogs').doc(),{action:action==='edit'?'store_payout_account_updated':'store_payment_routing_repaired',storeId,subaccountCode:code,previousLast4:str(dedicated.accountNumberLast4)||null,newLast4:last4,actor:session.email,actorRole:session.role,reason,createdAt:FieldValue.serverTimestamp()});
    });
    return reply({ok:true,message:action==='edit'?'Payout account updated and routing synchronized.':'Verified subaccount synchronized to checkout routing. No payment or payout status changed.'});
  }catch{return fail(providerUpdated?'Paystack payout update may have succeeded; local synchronization failed. Verify in Paystack before retrying.':'Settlement operation failed. No successful update was confirmed.',502);}
}
