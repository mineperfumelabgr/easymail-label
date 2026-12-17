import {ConfirmForm} from '../components/ConfirmAction';
import '../styles/admin-tablet.css';
import {
  Form,
  data,
  redirect,
  useActionData,
  useLoaderData,
  useNavigation,
} from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import {createPairing,setEmployeePin,disableEmployeePacking,revokePackingDevice} from "../services/packing-access.server";

function cleanName(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeName(value) {
  return cleanName(value).toLocaleLowerCase();
}

function duplicateNameError(error) {
  return error?.code === "P2002";
}

export async function loader({ request }) {
  const { session } = await authenticate.admin(request);
  const employees = await prisma.employee.findMany({
    where: { shop: session.shop },
    select: { id: true, name: true, packingEnabled:true },
    orderBy: { name: "asc" },
  });

  const devices=await prisma.packingDevice.findMany({where:{shop:session.shop,revokedAt:null,OR:[{tokenHash:{not:null}},{pairExpires:{gt:new Date()}}]},select:{id:true,name:true,lastSeenAt:true,pairExpires:true,employeeId:true},orderBy:{createdAt:"desc"}});
  return { employees,devices,packingUrl:new URL("/packing",process.env.SHOPIFY_APP_URL).href };
}

export async function action({ request }) {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const employeeId = String(form.get("employeeId") ?? "");

  try {
    if(intent==="packingPin"){
      const pin=String(form.get("pin")||"");
      try{await setEmployeePin(session.shop,employeeId,pin);}catch(e){if(e.code==="P2002")return {error:"This PIN is already used by another employee."};return {error:e.message};}
      return {success:"PIN saved. The employee can sign in on an authorized station.",revision:Date.now()};
    }
    if(intent==="packingDisable"){
      await disableEmployeePacking(session.shop,employeeId);return {success:"Packing Station access disabled."};
    }
    if(intent==="packingPair"){
      const name=cleanName(form.get("deviceName"));
      if(!name||name.length>100)return {error:"Enter a tablet name (up to 100 characters)."};
      const pair=await createPairing(session.shop,name);
      return data({pairCode:pair.code,success:"This code is valid for 15 minutes and can be used once."},{headers:{"Cache-Control":"no-store, private"}});
    }
    if(intent==="packingRevoke"){
      await revokePackingDevice(session.shop,String(form.get("deviceId")||""));return {success:"Tablet access revoked."};
    }
    if (intent === "add" || intent === "rename") {
      const name = cleanName(form.get("name"));
      if (!name) return { error: "Enter the employee name." };
      if (name.length > 100) {
        return { error: "The name can contain up to 100 characters." };
      }

      if (intent === "add") {
        await prisma.employee.create({
          data: {
            shop: session.shop,
            name,
            normalizedName: normalizeName(name),
          },
        });
      } else {
        const updated = await prisma.employee.updateMany({
          where: { id: employeeId, shop: session.shop },
          data: { name, normalizedName: normalizeName(name) },
        });
        if (!updated.count) return { error: "Employee not found." };
      }

      return redirect("/app/employees");
    }

    if (intent === "delete") {
      const assigned=await prisma.packingStationPending.count({where:{shop:session.shop,employeeId}});
      if(assigned)return {error:"Release or complete assigned orders before deleting this employee."};
      await disableEmployeePacking(session.shop,employeeId);
      const deleted = await prisma.employee.deleteMany({
        where: { id: employeeId, shop: session.shop },
      });
      if (!deleted.count) return { error: "Employee not found." };
      return redirect("/app/employees");
    }

    return { error: "Unknown action." };
  } catch (error) {
    if (duplicateNameError(error)) {
      return { error: "An employee with this name already exists." };
    }
    console.error("EMPLOYEE MANAGEMENT ERROR:", error);
    return { error: "Could not save your changes." };
  }
}

export default function EmployeesPage(){
  const {employees,devices,packingUrl}=useLoaderData();
  const result=useActionData();
  const busy=useNavigation().state!=="idle";
  return <main className="admin-settings">
    <h1>Employees and tablets</h1>
    {result?.error&&<p role="alert" className="admin-error">{result.error}</p>}
    {result?.success&&<p role="status" className="admin-success">{result.success}</p>}
    <section><h2>Add employee</h2><p>Manage the employees who prepare orders in admin and Packing Station. The selected employee is recorded on processed shipments.</p>
      <Form method="post" className="admin-form-row"><input type="hidden" name="intent" value="add"/>
        <label>Employee name<input name="name" required maxLength={100} placeholder="e.g. Simone" autoComplete="off"/></label><button disabled={busy}>Add employee</button>
      </Form>
    </section>
    <section><h2>Employees ({employees.length})</h2>{!employees.length&&<p>No employees yet. Add an employee to prepare shipments.</p>}
      {employees.map(employee=><article key={employee.id} className="admin-employee">
        <Form method="post" className="admin-form-row"><input type="hidden" name="intent" value="rename"/><input type="hidden" name="employeeId" value={employee.id}/>
          <label>Employee name<input name="name" required maxLength={100} defaultValue={employee.name} aria-label={'Employee name '+employee.name}/></label><button disabled={busy}>Save name</button>
        </Form>
        <ConfirmForm method="post" message={'Delete '+employee.name+'? Assigned orders must be completed or released first.'} disabled={busy}>
          <input type="hidden" name="intent" value="delete"/><input type="hidden" name="employeeId" value={employee.id}/><button disabled={busy}>Delete employee</button>
        </ConfirmForm>
        <p><strong>Packing Station:</strong> {employee.packingEnabled?'Access enabled':'Access disabled'}</p>
        <Form method="post" className="admin-form-row" key={employee.id+':'+String(result?.revision||'')}>
          <input type="hidden" name="intent" value="packingPin"/><input type="hidden" name="employeeId" value={employee.id}/>
          <label>New PIN<input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" placeholder="4 digits" required aria-label={'New PIN for '+employee.name}/></label><button disabled={busy}>{employee.packingEnabled?'Change PIN':'Set PIN'}</button>
        </Form><small>Personal four-digit PIN. Saved PINs are never displayed.</small>
        {employee.packingEnabled&&<ConfirmForm method="post" message={'Disable Packing Station access for '+employee.name+'?'} disabled={busy}><input type="hidden" name="intent" value="packingDisable"/><input type="hidden" name="employeeId" value={employee.id}/><button disabled={busy}>Disable access</button></ConfirmForm>}
      </article>)}
    </section>
    <section><h2>Authorized tablets</h2><p>Open Packing Station on the tablet and enter a pairing code. Once authorized, the tablet only needs the employee PIN.</p><p><a href={packingUrl} target="_blank" rel="noreferrer">Open Packing Station</a></p>
      <Form method="post" className="admin-form-row"><input type="hidden" name="intent" value="packingPair"/><label>Device name<input name="deviceName" defaultValue="Packing Station" required maxLength={100}/></label><button disabled={busy}>Generate pairing code</button></Form>
      {result?.pairCode&&<div className="admin-pair-code"><small>ONE-TIME CODE · 15 MINUTES</small><p>{result.pairCode}</p><small>Enter this code only on the tablet you want to authorize.</small></div>}
      {!devices.length&&<p>No authorized tablets or pending pairings.</p>}
      {devices.map(device=><article key={device.id} className="admin-device"><div><strong>{device.name}</strong><p>{device.lastSeenAt?'Authorized':'Waiting for pairing'}{device.employeeId?' · Employee signed in':''}</p></div>
        <ConfirmForm method="post" message={'Revoke access for '+device.name+'? The tablet will need a new pairing code.'} disabled={busy}><input type="hidden" name="intent" value="packingRevoke"/><input type="hidden" name="deviceId" value={device.id}/><button disabled={busy}>Revoke tablet</button></ConfirmForm>
      </article>)}
    </section>
  </main>;
}
