import {PDFDocument} from "pdf-lib";

const base="https://mineperfumelab.eshopservices.gr/manager/";
const limit=8*1024*1024;

export async function goodsMovement({orderName,resolveOrder}, request=fetch, env=process.env){
  if(!orderName || typeof resolveOrder!=="function") throw Error("missing_mapping");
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
  const rows=await resolveOrder(orderName,send);
  const matches=rows.filter(r=>r.orderName===orderName);
  if(matches.length!==1||!/^[1-9]\d{0,14}$/.test(String(matches[0].id)))throw Error("ambiguous_order");
  const res=await send("goods_movement_label.php?ord_id="+matches[0].id);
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
