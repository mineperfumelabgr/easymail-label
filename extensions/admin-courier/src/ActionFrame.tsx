import type {Api} from '@shopify/ui-extensions/admin.order-index.selection-action.render';
import type {ComponentChildren} from 'preact';
const adminApi=(globalThis as typeof globalThis & {shopify:Api}).shopify;
export function ActionFrame({heading,loading,busy,children}:{heading:string;loading:boolean;busy:boolean;children:ComponentChildren}){
 return <s-admin-action heading={heading} loading={loading}>{children}<s-button slot="secondary-actions" disabled={busy} onClick={()=>adminApi.close()}>Close</s-button></s-admin-action>;
}
