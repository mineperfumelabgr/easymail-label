import {PDFDocument} from 'pdf-lib';
import {authenticate} from '../shopify.server';
import {courierOrder,orderIds} from '../services/admin-courier.server';
import {printAcsVoucher,extractPdfBytesFromAcsResponse} from '../services/acs.server';
import {genikiLive,genikiSandbox} from '../services/geniki.server';
export async function loader({request}) {
  const {admin,session:{shop},cors}=await authenticate.admin(request);
  const headers={'Cache-Control':'private, no-store'};
  try{
    const params=new URL(request.url).searchParams;
    const selection=JSON.parse(params.get('selection')||'[]');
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
    return cors(new Response(await merged.save(),{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':'inline; filename="courier-vouchers.pdf"'}}));
  }catch(error){return cors(new Response(error.message,{status:400,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}}));}
}
