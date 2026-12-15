import type {Api} from '@shopify/ui-extensions/admin.order-index.selection-action.render';
declare const shopify: Api;
const base='https://easymail-label.onrender.com';
export const ids=()=>shopify.data.selected.map(item=>item.id);
export async function call(path:string,body?:unknown) {
  const token=await shopify.auth.idToken();
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,...body?{'Content-Type':'application/json'}:{}},...body?{body:JSON.stringify(body)}:{}});
  const result=await response.json();
  if(!response.ok||result.error)throw new Error(result.error||'Courier request failed.');
  return result;
}
export const preview=()=>call('/api/admin-courier?'+new URLSearchParams({orders:JSON.stringify(ids())}));
