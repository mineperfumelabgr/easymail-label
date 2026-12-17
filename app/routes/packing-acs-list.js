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

// One-use capabilities in request bodies only. Single instance, fail closed on restart.
import {jobs} from "../services/a4-jobs.server";
export async function action({request}){
  const headers={"Cache-Control":"no-store"};
  const reply=status=>new Response(null,{status,headers});
  if(request.method!=="POST")return reply(405);
  if(Number(request.headers.get("content-length"))>256)return reply(413);
  const key=await request.text();
  if(!/^[a-f0-9]{48}$/.test(key))return reply(400);
  if(request.headers.get("X-Mine-A4")==="prepare"){
    if(request.headers.get("Origin")!=="https://easymail-label.onrender.com")return reply(403);
    if(jobs.size>=8||jobs.has(key))return reply(409);
    const pdf=await loader({request});
    if(!pdf.ok)return reply(pdf.status);
    const bytes=await pdf.arrayBuffer();
    if(bytes.byteLength>16777216)return reply(413);
    if(jobs.size>=8||jobs.has(key))return reply(409);
    const job={bytes,until:Date.now()+60000};
    jobs.set(key,job);
    setTimeout(()=>{if(jobs.get(key)===job)jobs.delete(key)},60000).unref();
    return reply(204);
  }
  const job=jobs.get(key);
  if(!job)return reply(202);
  jobs.delete(key);
  if(Date.now()>job.until)return reply(410);
  return new Response(job.bytes,{headers:{...headers,"Content-Type":"application/pdf"}});
}

