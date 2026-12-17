import {useTranslation} from "../components/Language";
import {Form,useActionData,useLoaderData,useNavigation} from "react-router";
import {OperationsNav} from "./PackingOperations";
import Performance from "./StationPerformance";
function PinFields(){
  const tr=useTranslation();
 return <><label>{tr("New PIN")}<input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" required autoComplete="new-password" maxLength={4}/></label>
 <label>{tr("Repeat PIN")}<input name="repeat" type="password" inputMode="numeric" pattern="[0-9]{4}" required autoComplete="new-password" maxLength={4}/></label></>;
}
export default function StationAdmin(){
  const tr=useTranslation();
 const {view,staff,employee}=useLoaderData(),result=useActionData(),busy=useNavigation().state!=="idle";
 return <main className="packing-station ps-standalone po-operations">
  <header className="ps-header"><h1>{view==="staff"?tr("Employees"):tr("Performance")}</h1><Form method="post"><button name="intent" value="lock">{tr("Lock station")}</button></Form></header>
  <OperationsNav view={view}/>
  {view==="performance"?<Performance station/>:<section className="ps-panel" style={{padding:20}}>
   <h2>{tr("Employees")}</h2>
   {result?.error&&<p role="alert" className="ps-feedback ps-error">{tr(result.error)}</p>}
   {result?.success&&<p role="status" className="ps-feedback ps-success">{tr(result.success)}</p>}
   <div className="staffForms" key={result?.revision||0}>
    <details><summary>{tr("＋ Add employee")}</summary><Form method="post">
     <label>{tr("Employee name")}<input required name="name" maxLength={100}/></label><PinFields/>
     <button className="ps-primary" disabled={busy} name="intent" value="staffAdd">{tr("Add employee")}</button>
    </Form></details>
    {staff.map(person=>person.id===employee.id?<p key={person.id}>{person.name}{tr(" · Admin")}</p>:<details key={person.id}>
     <summary>{person.name} · {person.packingEnabled?tr("Active"):tr("Disabled")}</summary>
     <Form method="post"><input type="hidden" name="employeeId" value={person.id}/><PinFields/>
      <button className="ps-primary" disabled={busy} name="intent" value="staffPin">{person.packingEnabled?tr("Change PIN"):tr("Enable access")}</button>
      {person.packingEnabled&&<button className="ps-secondary" disabled={busy} formNoValidate name="intent" value="staffDisable" onClick={e=>{if(!window.confirm(tr("Disable station access for this employee?")))e.preventDefault()}}>{tr("Disable access")}</button>}
     </Form>
    </details>)}
   </div>
  </section>}
 </main>;
}
