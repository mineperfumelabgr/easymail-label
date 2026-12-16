import {authenticate} from '../shopify.server';
import {savedVoucherPdf} from '../services/admin-courier-print.server';
export async function loader({request}) {
  const {admin,session:{shop},cors}=await authenticate.admin(request);
  const headers={'Cache-Control':'private, no-store'};
  try{
    const selection=JSON.parse(new URL(request.url).searchParams.get('selection')||'[]');
    const bytes=await savedVoucherPdf(admin,shop,selection);
    return cors(new Response(bytes,{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':'inline; filename="courier-vouchers.pdf"'}}));
  }catch(error){return cors(new Response(error.message,{status:400,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}}));}
}
