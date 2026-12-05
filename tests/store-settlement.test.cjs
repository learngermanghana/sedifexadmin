const assert=require('node:assert/strict');
const {test}=require('node:test');
const path=require('node:path');
const load=require('./helpers/load-typescript.cjs');
const s=load(path.join(__dirname,'../lib/store-settlement.ts'),{'node:crypto':require('node:crypto')});
test('live subaccount must belong to this merchant and be active in GHS',()=>{
 const base={subaccount_code:'ACCT_example',active:true,currency:'GHS',metadata:JSON.stringify({storeId:'merchantA',platform:'sedifex'})};
 assert.equal(s.providerMatches(base,'merchantA','ACCT_example'),true);
 assert.equal(s.providerMatches(base,'merchantB','ACCT_example'),false);
 assert.equal(s.providerMatches({...base,active:false},'merchantA','ACCT_example'),false);
 assert.equal(s.providerMatches({...base,metadata:'{}'},'merchantA','ACCT_example'),false);
});
test('detect conflicting routes and explicit suspension',()=>{
 assert.deepEqual(Array.from(s.codes({paymentRouting:{subaccountCode:'ACCT_a'}},{paystackSubaccountCode:'ACCT_b'},{subaccountCode:'ACCT_a'})),['ACCT_a','ACCT_b']);
 assert.equal(s.restricted({paymentRouting:{status:'suspended'}},{},{}),true);
 assert.equal(s.legacySync({paymentRouting:{accountNumber:'123456789'}}),true);
 assert.equal(s.maskedAccount({account_number:'123456789'}),'6789');
 assert.notEqual(s.fingerprint({},{},{},['one']),s.fingerprint({},{},{},['two']));
});