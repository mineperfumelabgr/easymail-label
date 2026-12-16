import {Link,useLoaderData} from 'react-router';
import {authenticate} from '../shopify.server';
import {savedVoucherPdf} from '../services/admin-courier-print.server';
import {PrintDocuments} from '../components/PrintDocuments';
import '../styles/courier.css';

export async function loader({request}) {
  const {admin,session:{shop}}=await authenticate.admin(request);
  try {
    const selection=JSON.parse(new URL(request.url).searchParams.get('selection')||'[]');
    const bytes=await savedVoucherPdf(admin,shop,selection);
    return Response.json({pdf:bytes.toString('base64'),documentName:'Saved courier vouchers'},{headers:{'Cache-Control':'private, no-store'}});
  } catch(error) {
    return Response.json({error:error.message},{status:400,headers:{'Cache-Control':'private, no-store'}});
  }
}
export default function SavedVoucherPrint(){
  const result=useLoaderData();
  return <main className="courier">
    <header><h1>Print saved vouchers</h1><Link to="/app?view=daily">Voucher history</Link></header>
    <p>These are the existing labels from your selected operation.</p>
    {result.error?<section role="alert"><p>{result.error}</p><p>The voucher remains saved. Use Reprint vouchers or Voucher history to select it again.</p></section>:<>
      <p>If the print dialog does not open automatically, use Print saved courier vouchers below.</p>
      <PrintDocuments result={result}/>
    </>}
  </main>;
}
