export function metrics(f){
  const value=(k,max)=>Math.min(max,Math.max(0,Math.floor(Number(f.get(k))||0)));
  return {activeMs:value("activeMs",86400000),scanErrors:value("scanErrors",10000),units:value("packedUnits",100000)};
}
export function pickupCode(id){
  const n=String(id).split("/").pop();
  if(!/^[0-9]{1,20}$/.test(n))throw new Error("Missing pickup order ID");
  return "P"+n;
}

export function summarize(events){
  const rows=new Map();
  for(const e of events){
    const d=e.details||{};
    const r=rows.get(e.employeeId)||{name:e.employeeName,orders:0,parcels:0,single:0,multi:0,pickup:0,rework:0,skips:0,errors:0,measured:0,ms:0,timed:0};
    rows.set(e.employeeId,r);
    if(Number.isFinite(d.scanErrors)){r.errors+=d.scanErrors;r.measured++}
    if(e.action==="skip"){r.skips++;continue}
    r.orders++;
    r.parcels+=Math.max(1,Number(d.pieces)||1);
    if(d.rework)r.rework++;
    else if(d.pickup)r.pickup++;
    else if(d.units===1)r.single++;
    else if(d.units>1)r.multi++;
    if(d.activeMs>0){r.timed++;r.ms+=d.activeMs}
  }
  return [...rows.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
