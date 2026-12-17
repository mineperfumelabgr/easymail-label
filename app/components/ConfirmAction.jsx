import {useState} from 'react';
import {Form} from 'react-router';

// Browser confirm() can be suppressed by Shopify's embedded mobile WebView.
// Keep confirmation in the page and submit only after a separate explicit tap.
export function ConfirmButton({message,children,disabled,...props}){
  const [open,setOpen]=useState(false);
  return <span className="confirm-action">
    {!open?<button {...props} type="button" disabled={disabled} onClick={()=>setOpen(true)}>{children}</button>:<span role="group" aria-label="Confirm action" className="confirm-action-panel">
      <span>{message}</span><button {...props} type="submit" disabled={disabled}>Confirm</button><button type="button" disabled={disabled} onClick={()=>setOpen(false)}>Cancel</button>
    </span>}
  </span>;
}
export function ConfirmForm({message,children,disabled,...props}){
  const [open,setOpen]=useState(false);
  return <Form {...props} onSubmit={event=>{if(!open){event.preventDefault();setOpen(true);}}}>
    <div hidden={open}>{children}</div>
    {open&&<div className="confirm-action-panel" role="group" aria-label="Confirm action"><p>{message}</p><button type="submit" disabled={disabled}>Confirm</button><button type="button" disabled={disabled} onClick={()=>setOpen(false)}>Cancel</button></div>}
  </Form>;
}
