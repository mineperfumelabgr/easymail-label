import {authenticate} from "../shopify.server";
import {loadPackingPage} from "../services/packing-page.server";
import {packingAction} from "../services/packing-station.server";
import PackingStation from "../components/PackingStation";

export async function loader({request}){
  const {admin,session:{shop}}=await authenticate.admin(request);
  return loadPackingPage(request,admin,shop);
}
export async function action({request}){
  const {admin,session:{shop}}=await authenticate.admin(request);
  try{return await packingAction(admin,shop,await request.formData());}
  catch(e){return {error:String(e.message||"Packing request failed.")};}
}
export default PackingStation;
