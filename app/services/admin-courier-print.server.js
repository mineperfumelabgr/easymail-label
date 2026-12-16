import {PDFDocument} from 'pdf-lib';
import {courierOrder,orderIds} from './admin-courier.server';
import {printAcsVoucher,extractPdfBytesFromAcsResponse} from './acs.server';
import {genikiLive,genikiSandbox} from './geniki.server';

// Keep carrier requests bounded. Results retain input order even if downloads
// finish out of order. Drain in-flight reads after a failure, then reject the
// entire document; never expose a partially printed batch or retry issuance.
async function downloadDocuments(jobs) {
  const documents=new Array(jobs.length);
  let next=0,failed=false,error;
  async function worker() {
    while(!failed&&next<jobs.length){
      const index=next++;
      try{
        const source=await PDFDocument.load(await jobs[index]());
        if(!source.getPageCount())throw new Error('Voucher PDF has no printable pages.');
        documents[index]=source;
      }catch(cause){failed=true;error??=cause;}
    }
  }
  await Promise.all(Array.from({length:Math.min(3,jobs.length)},()=>worker()));
  if(failed)throw error;
  return documents;
}

export async function savedVoucherPdf(admin,shop,selection) {
  if(!Array.isArray(selection))throw new Error('Invalid voucher selection.');
  orderIds(selection.map(s=>s.orderId));
  // Recheck each selected order through the existing shop/environment-scoped
  // lookup. Validate the entire selection before contacting any carrier.
  // Shopify reads remain sequential to preserve existing API pressure.
  const orders=new Map(),jobs=[],keys=new Map();
  function authenticate(api) {
    // Request-local promises share concurrent authentication, including errors.
    // Never share keys across shops, environments, or later print requests.
    if(!keys.has(api))keys.set(api,api.authenticate());
    return keys.get(api);
  }
  for(const entry of selection){
    if(!orders.has(entry.orderId))orders.set(entry.orderId,await courierOrder(admin,shop,entry.orderId));
    const {shipments}=orders.get(entry.orderId);
    const row=shipments.find(s=>s.id===entry.shipmentId);
    if(!row||['Cancelled','Superseded'].includes(row.status))throw new Error('Voucher unavailable. Refresh the selection.');
    const api=row.environment==='test'?genikiSandbox:genikiLive;
    if(entry.returnCoupon){
      if(row.carrier!=='Geniki'||!row.returnSerial)throw new Error('No return coupon exists for this shipment.');
      jobs.push(async()=>api.returnPdf(await authenticate(api),row.returnSerial));
    }else if(row.carrier==='ACS'){
      jobs.push(async()=>extractPdfBytesFromAcsResponse(await printAcsVoucher(row.voucher,{printType:1,startPosition:1})));
    }else{
      if(row.carrier!=='Geniki')throw new Error('Unsupported voucher carrier.');
      const numbers=Array.isArray(row.labels)&&row.labels.length?row.labels:[row.voucher];
      if(numbers.some(number=>!number))throw new Error('Voucher number unavailable. Refresh the selection.');
      for(const number of numbers)jobs.push(async()=>api.pdf(await authenticate(api),number));
    }
  }
  const documents=await downloadDocuments(jobs);
  const merged=await PDFDocument.create();
  // Merge only after every requested PDF has downloaded and parsed correctly.
  for(const source of documents){
    for(const page of await merged.copyPages(source,source.getPageIndices()))merged.addPage(page);
  }
  if(!merged.getPageCount())throw new Error('No printable voucher pages.');
  return Buffer.from(await merged.save());
}
