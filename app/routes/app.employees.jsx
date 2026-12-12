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
      try{await setEmployeePin(session.shop,employeeId,pin);}catch(e){if(e.code==="P2002")return {error:"PIN già utilizzato da un altro dipendente."};return {error:e.message};}
      return {success:"PIN salvato. Il dipendente può accedere dalla postazione autorizzata.",revision:Date.now()};
    }
    if(intent==="packingDisable"){
      await disableEmployeePacking(session.shop,employeeId);return {success:"Accesso Packing Station disabilitato."};
    }
    if(intent==="packingPair"){
      const name=cleanName(form.get("deviceName"));
      if(!name||name.length>100)return {error:"Inserisci un nome per il tablet (max 100 caratteri)."};
      const pair=await createPairing(session.shop,name);
      return data({pairCode:pair.code,success:"Codice valido per 15 minuti e utilizzabile una sola volta."},{headers:{"Cache-Control":"no-store, private"}});
    }
    if(intent==="packingRevoke"){
      await revokePackingDevice(session.shop,String(form.get("deviceId")||""));return {success:"Tablet scollegato."};
    }
    if (intent === "add" || intent === "rename") {
      const name = cleanName(form.get("name"));
      if (!name) return { error: "Inserisci il nome del dipendente." };
      if (name.length > 100) {
        return { error: "Il nome può contenere al massimo 100 caratteri." };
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
        if (!updated.count) return { error: "Dipendente non trovato." };
      }

      return redirect("/app/employees");
    }

    if (intent === "delete") {
      const assigned=await prisma.packingStationPending.count({where:{shop:session.shop,employeeId}});
      if(assigned)return {error:"Rilascia o completa gli ordini assegnati prima di eliminare questo dipendente."};
      await disableEmployeePacking(session.shop,employeeId);
      const deleted = await prisma.employee.deleteMany({
        where: { id: employeeId, shop: session.shop },
      });
      if (!deleted.count) return { error: "Dipendente non trovato." };
      return redirect("/app/employees");
    }

    return { error: "Operazione non riconosciuta." };
  } catch (error) {
    if (duplicateNameError(error)) {
      return { error: "Esiste già un dipendente con questo nome." };
    }
    console.error("EMPLOYEE MANAGEMENT ERROR:", error);
    return { error: "Non è stato possibile salvare le modifiche." };
  }
}

const inputStyle = {
  boxSizing: "border-box",
  width: "100%",
  minWidth: 0,
  minHeight: 40,
  padding: "8px 12px",
  border: "1px solid #8c9196",
  borderRadius: 8,
  font: "inherit",
};

const buttonStyle = {
  minHeight: 40,
  padding: "8px 14px",
  border: "1px solid #8c9196",
  borderRadius: 8,
  background: "#fff",
  color: "#202223",
  font: "inherit",
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

export default function EmployeesPage() {
  const { employees,devices,packingUrl } = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";

  return (
    <s-page heading="Dipendenti">
      <s-section heading="Aggiungi dipendente">
        <s-paragraph>
          Gestisci i nomi disponibili nel batch ACS. Il nome selezionato verrà
          aggiunto come tag Shopify agli ordini elaborati.
        </s-paragraph>
        {actionData?.error ? (
          <s-banner tone="critical">
            <s-text>{actionData.error}</s-text>
          </s-banner>
        ) : null}
        <Form
          method="post"
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr) auto",
            alignItems: "end",
            gap: 12,
            marginTop: 16,
          }}
        >
          <input type="hidden" name="intent" value="add" />
          <label style={{ display: "grid", gap: 6, fontWeight: 600 }}>
            Nome
            <input
              name="name"
              type="text"
              autoComplete="off"
              maxLength={100}
              placeholder="Es. Simone"
              style={inputStyle}
              required
            />
          </label>
          <button type="submit" style={buttonStyle} disabled={busy}>
            Aggiungi
          </button>
        </Form>
      </s-section>

      <s-section heading={`Elenco dipendenti (${employees.length})`}>
        {employees.length ? (
          <div style={{ display: "grid", gap: 12 }}>
            {employees.map((employee) => (
              <div
                key={employee.id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) auto",
                  gap: 12,
                  alignItems: "center",
                  paddingBottom: 12,
                  borderBottom: "1px solid #e1e3e5",
                }}
              >
                <Form
                  method="post"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "minmax(0, 1fr) auto",
                    gap: 8,
                    alignItems: "center",
                  }}
                >
                  <input type="hidden" name="intent" value="rename" />
                  <input type="hidden" name="employeeId" value={employee.id} />
                  <input
                    name="name"
                    type="text"
                    aria-label={`Nome dipendente ${employee.name}`}
                    autoComplete="off"
                    maxLength={100}
                    defaultValue={employee.name}
                    style={inputStyle}
                    required
                  />
                  <button type="submit" style={buttonStyle} disabled={busy}>
                    Salva
                  </button>
                </Form>
                <Form
                  method="post"
                  onSubmit={(event) => {
                    if (!window.confirm(`Eliminare ${employee.name}?`)) {
                      event.preventDefault();
                    }
                  }}
                >
                  <input type="hidden" name="intent" value="delete" />
                  <input type="hidden" name="employeeId" value={employee.id} />
                  <button type="submit" style={buttonStyle} disabled={busy}>
                    Elimina
                  </button>
                </Form>
              </div>
            ))}
          </div>
        ) : (
          <s-paragraph>
            Non hai ancora aggiunto dipendenti. Aggiungine almeno uno per
            selezionare il nome nel batch.
          </s-paragraph>
        )}
      </s-section>
      <s-section heading="Packing Station · PIN dipendenti">
        <s-paragraph>Ogni dipendente usa un PIN personale di 4 cifre. Il PIN non è visibile dopo il salvataggio; puoi sostituirlo in qualsiasi momento.</s-paragraph>
        {actionData?.success&&<s-banner tone="success"><s-text>{actionData.success}</s-text></s-banner>}
        <div style={{display:"grid",gap:12,marginTop:16}}>
          {employees.map(employee=><div key={employee.id} style={{padding:14,border:"1px solid #d5dde5",borderRadius:10,display:"grid",gap:10}}>
            <div style={{display:"flex",justifyContent:"space-between",gap:12}}><strong>{employee.name}</strong><span style={{color:employee.packingEnabled?"#17683b":"#596777",fontSize:13}}>{employee.packingEnabled?"Accesso attivo":"Accesso non attivo"}</span></div>
            <Form method="post" style={{display:"flex",gap:8,flexWrap:"wrap"}} key={employee.id+":"+String(actionData?.revision||"")}>
              <input type="hidden" name="intent" value="packingPin"/><input type="hidden" name="employeeId" value={employee.id}/>
              <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" placeholder="4 cifre" required aria-label={"Nuovo PIN "+employee.name} style={{...inputStyle,width:120}}/>
              <button type="submit" disabled={busy} style={buttonStyle}>{employee.packingEnabled?"Cambia PIN":"Imposta PIN"}</button>
            </Form>
            {employee.packingEnabled&&<Form method="post" onSubmit={e=>{if(!window.confirm("Disabilitare l'accesso di "+employee.name+"?"))e.preventDefault();}}><input type="hidden" name="intent" value="packingDisable"/><input type="hidden" name="employeeId" value={employee.id}/><button type="submit" style={buttonStyle} disabled={busy}>Disabilita accesso</button></Form>}
          </div>)}
        </div>
      </s-section>
      <s-section heading="Tablet autorizzati">
        <s-paragraph>Apri la Packing Station sul tablet e inserisci il codice di associazione. Una volta autorizzato, il tablet richiederà solo il PIN del dipendente.</s-paragraph>
        <p><a href={packingUrl} target="_blank" rel="noreferrer">Apri Packing Station web ↗</a></p>
        <Form method="post" style={{display:"flex",gap:8,alignItems:"end",flexWrap:"wrap",margin:"16px 0"}}>
          <input type="hidden" name="intent" value="packingPair"/>
          <label style={{display:"grid",gap:6,flex:1,minWidth:160}}>Nome dispositivo<input name="deviceName" defaultValue="Packing Station" required maxLength={100} style={inputStyle}/></label>
          <button type="submit" style={buttonStyle} disabled={busy}>Genera codice di associazione</button>
        </Form>
        {actionData?.pairCode&&<div style={{background:"#eaf2ff",border:"1px solid #9dbbe1",borderRadius:10,padding:16,marginBottom:16}}><small>CODICE MONOUSO · 15 MINUTI</small><p style={{fontWeight:750,fontSize:21,letterSpacing:1,overflowWrap:"anywhere",margin:"8px 0"}}>{actionData.pairCode}</p><small>Inseriscilo soltanto sul tablet da autorizzare.</small></div>}
        {devices.length===0?<s-paragraph>Nessun tablet autorizzato o in attesa di associazione.</s-paragraph>:devices.map(device=><div key={device.id} style={{display:"flex",gap:10,justifyContent:"space-between",alignItems:"center",padding:"12px 0",borderBottom:"1px solid #e1e3e5"}}><div><strong>{device.name}</strong><div style={{fontSize:13,color:"#596777"}}>{device.lastSeenAt?"Autorizzato":"In attesa di associazione"}{device.employeeId?" · Sessione operatore presente":""}</div></div><Form method="post" onSubmit={e=>{if(!window.confirm("Revocare questo dispositivo?"))e.preventDefault();}}><input type="hidden" name="intent" value="packingRevoke"/><input type="hidden" name="deviceId" value={device.id}/><button type="submit" disabled={busy} style={buttonStyle}>Revoca</button></Form></div>)}
      </s-section>
    </s-page>
  );
}
