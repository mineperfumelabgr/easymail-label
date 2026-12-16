import type {} from '@shopify/ui-extensions/admin.order-index.selection-print-action.render';
import type {ComponentChildren} from 'preact';
export function PrintFrame({src,children}:{src?:string;children:ComponentChildren}){
 return <s-admin-print-action src={src}>{children}</s-admin-print-action>;
}
