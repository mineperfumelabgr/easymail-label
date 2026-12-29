import {sessionVoucher} from "../services/packing-station.server";
import {packingAdmin} from "../services/packing-access.server";
import db from "../db.server";
import {checkOrigin,deviceFor,packingIdentity} from "../services/packing-access.server";
import {goodsMovement,managerRows} from "../services/eshop-documents.server";

export async function action({request}){
  checkOrigin(request);
  const identity=await packingIdentity(request,await deviceFor(request));
  const fail=status=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
  if(!identity)return fail(401);
  const {shop,employee}=identity;
  const form=await request.formData();
  const sessionId=form.get("sessionId");
  const row=await db.packingStationPending.findFirst({where:{shop,employeeId:employee.id},orderBy:[{position:"asc"},{createdAt:"asc"}]});
  if(!row||row.id!==sessionId||row.state!=="label")return fail(409);
  const check=await db.packingAudit.findFirst({where:{shop,sessionId,action:"product_check"}});
  if(!check?.details?.early)return fail(409);
  try{
    const bytes=form.get("kind")==="voucher"?Buffer.from(await sessionVoucher(await packingAdmin(identity),shop,row),"base64"):await goodsMovement({orderName:row.orderName,resolveRows:managerRows});
    if(!await db.packingStationPending.findFirst({where:{shop,id:sessionId,employeeId:employee.id,state:"label"}}))return fail(409);
    return new Response(bytes,{headers:{"Cache-Control":"private, no-store","Content-Type":"application/pdf","X-Content-Type-Options":"nosniff"}});
  }catch{return fail(503)}
}

