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

// Accept only explicit, unambiguous rows with a matching source and internal ID.
export async function managerRows(reference,send){
  const res=await send("orders.php");
  if(res.status!==200||!res.headers.get("content-type")?.toLowerCase().startsWith("text/html")||!res.body)throw Error("orders_unavailable");
  const chunks=[];
  let size=0;
  for await(const part of res.body){
    if((size+=part.length)>limit)throw Error("orders_too_large");
    chunks.push(part);
  }
  const html=Buffer.concat(chunks).toString().replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi," ");
  const rows=[];
  const visibleText=cell=>cell.replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ")
    .replace(/&#(x[\da-f]+|\d+);/gi,(_,n)=>String.fromCodePoint(n[0].toLowerCase()==="x"?parseInt(n.slice(1),16):Number(n))).trim();
  const header=cell=>visibleText(cell).normalize("NFD").replace(/\p{M}/gu,"").toUpperCase().replace(/\s+/g," ").trim();
  for(const [,table] of html.matchAll(/<table\b[^>]*>((?:(?!<table\b)[\s\S])*?)<\/table\s*>/gi)){
    let via=-1,idColumn=-1,width=0;
    // The manager omits end tags, including the header row's </tr>.
    // Bound each row and cell at the next opening tag or explicit end.
    for(const fragment of table.split(/<tr\b[^>]*>/i).slice(1)){
      const body=fragment.split(/<\/tr\s*>/i,1)[0];
      const cells=body.split(/<t[dh]\b[^>]*>/i).slice(1)
        .map(cell=>cell.split(/<\/t[dh]\s*>/i,1)[0]);
      if(/<(?:td|th)\b[^>]*\b(?:colspan|rowspan)\s*=\s*["']?(?!1\b)\d/i.test(body)){
        if(via>=0)throw Error("unsupported_table");
        continue;
      }
      const headings=cells.map(header);
      if(headings.includes("ΜΕΣΩ")){
        if(headings.indexOf("ΜΕΣΩ")!==headings.lastIndexOf("ΜΕΣΩ"))throw Error("ambiguous_header");
        via=headings.indexOf("ΜΕΣΩ");
        idColumn=headings.indexOf("ID");
        if(idColumn!==headings.lastIndexOf("ID"))throw Error("ambiguous_header");
        width=cells.length;
        continue;
      }
      if(via<0||cells.length!==width)continue;
      const visible=visibleText(cells[via]).replace(/\s+/g,"");
      const source=/^MinePerfumeLab#(?:WB-)?([1-9][0-9]*)$/i.exec(visible);
      if(!source||"WB-"+source[1]!==reference)continue;
      if(idColumn<0)throw Error("missing_id_column");
      const idText=visibleText(cells[idColumn]);
      if(!/^[1-9]\d{0,14}$/.test(idText))throw Error("invalid_document_id");
      const ids=new Set([Number(idText)]);
      for(const [, ,href] of body.matchAll(/<a\b[^>]*?\shref\s*=\s*(["'])(.*?)\1/gi)){
        if(!href.includes("goods_movement_label.php"))continue;
        const url=new URL(href.replaceAll("&amp;","&"),base);
        if(url.origin+url.pathname!==base+"goods_movement_label.php")continue;
        for(const id of url.searchParams.getAll("ord_id")){
          if(!/^[1-9]\d{0,14}$/.test(id))throw Error("invalid_document_id");
          ids.add(Number(id));
        }
      }
      if(ids.size!==1)throw Error("ambiguous_mapping");
      rows.push({reference,id:[...ids][0]});
    }
  }
  return rows;
}
