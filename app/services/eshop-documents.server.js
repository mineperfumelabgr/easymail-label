import {PDFDocument} from "pdf-lib";

const base="https://mineperfumelab.eshopservices.gr/manager/";
const limit=8*1024*1024;

export async function goodsMovement({orderName,resolveRows}, request=fetch, env=process.env){
  const match=typeof orderName==="string" && /^#?WB-([1-9][0-9]{0,14})$/.exec(orderName);
  if(!match) throw Error("invalid_order_name");
  if(typeof resolveRows!=="function")throw Error("mapping_unavailable");
  const {ESHOP_SYSTEM:system,ESHOP_USERNAME:user,ESHOP_PASSWORD:password}=env;
  if(!system||!user||!password) throw Error("missing_configuration");
  const signal=AbortSignal.timeout(20000);
  const jar=new Map();
  async function send(path,body){
    const url=new URL(path,base);
    if(!url.href.startsWith(base)) throw Error("invalid_destination");
    const headers={Cookie:[...jar.values()].join("; ")};
    const res=await request(url,{method:body?"POST":"GET",body,headers,signal,redirect:"manual",cache:"no-store"});
    for(const entry of res.headers.getSetCookie()){
      const pair=entry.split(";")[0];
      jar.set(pair.split("=")[0],pair);
    }
    return res;
  }
  const start=await send("./");
  await start.body?.cancel();
  const login=await send("login.php",new URLSearchParams({pass1:system,pass2:user,pass3:password}));
  await login.body?.cancel();
  if(![200,302,303].includes(login.status)||!jar.has("PHPSESSID"))throw Error("login_failed");
  const reference="WB-"+match[1];
  const rows=await resolveRows(reference,send);
  const hits=rows.filter(row=>row.reference===reference||row.reference==="#"+reference);
  if(hits.length!==1||!Number.isSafeInteger(hits[0].id)||hits[0].id<1)throw Error("ambiguous_mapping");
  const res=await send("goods_movement_label.php?ord_id="+hits[0].id);
  if(res.status!==200||res.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/pdf"||!res.body){
    await res.body?.cancel();
    throw Error("document_unavailable");
  }
  const chunks=[];
  let size=0;
  for await(const part of res.body){
    if((size+=part.length)>limit)throw Error("oversized_pdf");
    chunks.push(part);
  }
  const bytes=Buffer.concat(chunks);
  if(bytes.subarray(0,5).toString()!=="%PDF-")throw Error("invalid_pdf");
  const pdf=await PDFDocument.load(bytes,{throwOnInvalidObject:true});
  if(!pdf.getPageCount()||pdf.getPageCount()>20)throw Error("invalid_pages");
  return bytes;
}
