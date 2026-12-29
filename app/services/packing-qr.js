export async function fetchQR(sessionId,progress,request=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms)),options={}){
  const {kind="qr",attempts=3,signal}=options;
  for(let i=1;i<=attempts;i++){
    signal?.throwIfAborted();
    progress(i);
    try{
      const response=await request("/packing-document",{method:"POST",body:new URLSearchParams({sessionId,kind}),cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(22000)]):AbortSignal.timeout(22000)});
      if([401,403,409].includes(response.status))break;
      if(response.ok&&response.headers.get("content-type")==="application/pdf"){
        const bytes=new Uint8Array(await response.arrayBuffer());
        if(String.fromCharCode(...bytes.slice(0,5))==="%PDF-"){
          let binary="";
          for(let offset=0;offset<bytes.length;offset+=8192)binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
          return btoa(binary);
        }
      }
    }catch{}
    if(i<attempts&&!signal?.aborted)await wait(5000);
  }
  throw Error("QR unavailable");
}

export async function sendPair(sendLabel,sendQR){
  await sendLabel();
  if(sendQR)await sendQR();
}
