import {PDFDocument} from 'pdf-lib';
import {courierOrder,orderIds} from './admin-courier.server';
import {printAcsVoucher,extractPdfBytesFromAcsResponse} from './acs.server';
import {genikiLive,genikiSandbox} from './geniki.server';
export async function savedVoucherPdf(admin,shop,selection) {
  if(!Array.isArray(selection))throw new Error('Invalid voucher selection.');
  orderIds(selection.map(s=>s.orderId));
  const merged=await PDFDocument.create();
  for(const entry of selection){
    const {shipments}=await courierOrder(admin,shop,entry.orderId);
    const row=shipments.find(s=>s.id===entry.shipmentId);
    if(!row||['Cancelled','Superseded'].includes(row.status))throw new Error('Voucher unavailable. Refresh the selection.');
    const api=row.environment==='test'?genikiSandbox:genikiLive;
    const key=row.carrier==='Geniki'?await api.authenticate():null;
    let documents;
    if(entry.returnCoupon){
    if(row.carrier!=='Geniki'||!row.returnSerial)throw new Error('No return coupon exists for this shipment.');
    documents=[await api.returnPdf(key,row.returnSerial)];
    }else if(row.carrier==='ACS')documents=[extractPdfBytesFromAcsResponse(await printAcsVoucher(row.voucher,{printType:1,startPosition:1}))];
    else{
    documents=[];
    for(const number of row.labels||[row.voucher])documents.push(await api.pdf(key,number));
    }
    for(const bytes of documents){
    const source=await PDFDocument.load(bytes);
    for(const page of await merged.copyPages(source,source.getPageIndices()))merged.addPage(page);
    }
  }
  if(!merged.getPageCount())throw new Error('No printable voucher pages.');
  return Buffer.from(await merged.save());
}
