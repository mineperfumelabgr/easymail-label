export const jobs=new Map();
export function queuePdf(key,bytes){
  if(!/^[a-f0-9]{48}$/.test(key)||jobs.size>=8||jobs.has(key)||bytes.length>16777216||!bytes.subarray(0,1024).includes(Buffer.from("%PDF-")))throw new Error("Cannot transfer PDF. Use Print A4 on the existing list.");
  const job={bytes,until:Date.now()+60000};
  jobs.set(key,job);
  setTimeout(()=>{if(jobs.get(key)===job)jobs.delete(key)},60000).unref();
}
