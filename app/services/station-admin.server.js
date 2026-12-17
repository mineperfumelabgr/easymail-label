import db from "../db.server";
import {validPin,pinHash,pinKey,setEmployeePin,disableEmployeePacking} from "./packing-access.server";

// Bound to the existing owner record, never to a display name or a PIN value.
const owner="cmwnhr35l0002r83954330581";
export const isManager=identity=>identity?.employee?.id===owner;
export async function staffAction(identity,form){
  if(!isManager(identity))return {error:"Access denied."};
  const {shop}=identity, intent=form.get("intent"),id=String(form.get("employeeId")||"");
  const name=String(form.get("name")||"").trim().replace(/\s+/g," ");
  const pin=String(form.get("pin")||"");
  if(intent!=="staffDisable"&&(!validPin(pin)||pin!==form.get("repeat")))return {error:"Enter the same four digits twice."};
  try{
    if(intent==="staffAdd"){
      if(!name||name.length>100||name.toLowerCase()==="admin")return {error:"Choose a different employee name."};
      await db.employee.create({data:{shop,name,normalizedName:name.toLowerCase(),packingEnabled:true,packingPinKey:pinKey(shop,pin),packingPinHash:pinHash(shop,pin)}});
    }else{
      if(!id||id===owner||!await db.employee.findFirst({where:{shop,id},select:{id:true}}))return {error:"Access denied."};
      if(intent==="staffPin")await setEmployeePin(shop,id,pin);
      else if(intent==="staffDisable"){
        if(await db.packingStationPending.count({where:{shop,employeeId:id}}))return {error:"Finish or release assigned orders first."};
        await disableEmployeePacking(shop,id);
      }else return {error:"Access denied."};
    }
    return {success:"Changes saved."};
  }catch(e){return {error:e.code==="P2002"?"Name or PIN already in use.":"Could not save changes."};}
}
