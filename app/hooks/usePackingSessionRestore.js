import {useEffect,useRef,useState} from 'react';

// A fresh document may initially arrive without the saved browser cookies.
// Revalidate once from the app's own origin before asking to pair again. The
// server still validates the same device cookie, revocation and employee PIN
// session. Never create credentials or repeat a pairing/login automatically.
export function usePackingSessionRestore(mode,revalidate){
  const required=useRef(mode==='pair'||mode==='pin');
  const request=useRef(null);
  const [checking,setChecking]=useState(required.current);
  useEffect(()=>{
    if(!required.current)return;
    let mounted=true;
    request.current??=Promise.resolve().then(()=>revalidate());
    request.current.catch(()=>{}).finally(()=>{if(mounted)setChecking(false);});
    return ()=>{mounted=false;};
  },[revalidate]);
  return checking;
}
