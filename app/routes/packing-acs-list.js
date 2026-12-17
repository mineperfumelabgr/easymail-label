import {deviceFor,packingIdentity,packingAdmin,noStoreHeaders} from "../services/packing-access.server";
import {operationsAction} from "../services/packing-operations.server";

export async function loader({request}){
  const headers=noStoreHeaders();
  const fail=(message,status)=>new Response(message,{status,headers:{...headers,"Content-Type":"text/plain; charset=utf-8"}});
  const device=await deviceFor(request);
  const identity=device&&await packingIdentity(request,device);
  if(!identity)return fail("Sign in to Packing Station and reopen this list.",401);
  const params=new URL(request.url).searchParams;
  const number=params.get("number")||"",date=params.get("date")||"";
  if(!/^\d+$/.test(number))return fail("Invalid list number.",400);
  try{
    const admin=await packingAdmin(identity);
    const result=await operationsAction(admin,identity,new URLSearchParams({intent:"acsPrintList",date,number}));
    const bytes=Buffer.from(result.pdf,"base64");
    if(!bytes.subarray(0,1024).includes(Buffer.from("%PDF-")))throw new Error("Invalid PDF");
    return new Response(bytes,{headers:{...headers,"Content-Type":"application/pdf","Content-Disposition":'inline; filename="ACS-'+number+'.pdf"'}});
  }catch{
    return fail("ACS PDF unavailable. Return to Daily Handover and retry Print A4 for this list. Do not generate another list.",502);
  }
}
