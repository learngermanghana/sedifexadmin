import { recordManualPayment } from '@/app/admin/payments/actions';
export default function ManualPaymentForm({stores,storeId,purpose='merchant'}:{stores:{id:string;name:string}[];storeId?:string;purpose?:'merchant'|'subscription'}) {
  const cls='w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
  return <details className="rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer font-semibold text-indigo-700">+ Record {purpose==='subscription'?'subscription':'manual'} payment</summary>
    <p className="my-3 text-sm text-slate-600">Record funds already received outside Sedifex. Do not enter a transaction already tracked by Quick Pay, POS or booking checkout. This is an admin receipt record, not a provider verification or a change to a booking balance or subscription entitlement.</p>
    <form action={recordManualPayment} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <input type="hidden" name="purpose" value={purpose}/>
      <label className="text-sm">Business<select required className={cls} name="storeId" defaultValue={storeId||''}><option value="">Select business</option>{stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label className="text-sm">External receipt / reference<input required maxLength={120} className={cls} name="reference"/></label>
      <label className="text-sm">Amount<input required type="number" min="0.01" max="999999999.99" step="0.01" className={cls} name="amount"/></label>
      <label className="text-sm">Currency<select className={cls} name="currency">{['GHS','USD','EUR','GBP'].map(v=><option key={v}>{v}</option>)}</select></label>
      <label className="text-sm">Method<select className={cls} name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="mobile_money">Mobile money (external)</option><option value="other">Other</option></select></label>
      <label className="text-sm">Date received (UTC)<input required type="date" max={new Date().toISOString().slice(0,10)} className={cls} name="receivedOn"/></label>
      <label className="text-sm">Payer (optional)<input maxLength={200} className={cls} name="customer"/></label>
      <label className="text-sm sm:col-span-2">Evidence / reason (required)<input required maxLength={500} className={cls} name="note" placeholder="External receipt or bank statement reference"/></label>
      <label className="flex items-start gap-2 text-sm sm:col-span-2"><input required type="checkbox" name="confirmed"/> I checked that funds were received and this payment is not already recorded.</label>
      <button className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white">Save receipt record</button>
    </form></details>;
}
