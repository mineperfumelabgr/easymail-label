// Keep the public origin consistent for both document and single-fetch actions.
export function packingProxyHeaders(path,configuredUrl){
  if(!["/packing","/packing/","/packing.data","/packing/_.data"].includes(path))return null;
  const origin=new URL(configuredUrl||"https://easymail-label.onrender.com");
  return {host:origin.host,"x-forwarded-host":origin.host,"x-forwarded-proto":origin.protocol.slice(0,-1),"x-forwarded-port":origin.port||(origin.protocol==="https:"?"443":"80")};
}
