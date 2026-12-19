import {createHash,createHmac,randomBytes,scryptSync,timingSafeEqual} from "node:crypto";
import {createCookie} from "react-router";
import db from "../db.server";
import {unauthenticated} from "../shopify.server";

const deviceCookie=createCookie("__Host-mine_packing_device",{httpOnly:true,secure:true,sameSite:"strict",path:"/",maxAge:60*60*24*365});
const sessionCookie=createCookie("__Host-mine_packing_session",{httpOnly:true,secure:true,sameSite:"strict",path:"/",maxAge:60*60*12});
const digest=value=>createHash("sha256").update(value).digest("hex");
const randomToken=()=>randomBytes(32).toString("base64url");
const secret=()=>{const value=process.env.SHOPIFY_API_SECRET;if(!value)throw new Error("Packing authentication is not configured.");return value;};
export const validPin=pin=>/^\d{4}$/.test(String(pin));
export function pinKey(shop,pin){return createHmac("sha256",secret()).update("packing-pin:"+shop+":"+pin).digest("hex");}
export function pinHash(shop,pin){
  const salt=randomBytes(16).toString("hex");
  return salt+":"+scryptSync(pinKey(shop,pin),salt,32).toString("hex");
}
export function verifyPinHash(shop,pin,stored){
  if(!validPin(pin)||typeof stored!=="string"||!/^([0-9a-f]{32}):([0-9a-f]{64})$/.test(stored))return false;
  const [salt,hash]=stored.split(":");
  return timingSafeEqual(scryptSync(pinKey(shop,pin),salt,32),Buffer.from(hash,"hex"));
}
export function noStoreHeaders(){return {"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow","X-Content-Type-Options":"nosniff"};}
export function checkOrigin(request){
  const expected=new URL(process.env.SHOPIFY_APP_URL||request.url).origin;
  if(request.headers.get("Origin")!==expected)throw new Response("Forbidden",{status:403,headers:noStoreHeaders()});
}
function cookieToken(value){return typeof value==="string"&&/^[A-Za-z0-9_-]{43}$/.test(value)?value:null;}
const cookieHeader=request=>request.headers.get("Cookie");
export async function deviceFor(request){
  const token=cookieToken(await deviceCookie.parse(cookieHeader(request)));
  if(!token)return null;
  return db.packingDevice.findFirst({where:{tokenHash:digest(token),revokedAt:null}});
}
export async function packingIdentity(request,device){
  if(!device?.sessionHash||!device.employeeId||!device.sessionExpires||device.sessionExpires<=new Date())return null;
  const token=cookieToken(await sessionCookie.parse(cookieHeader(request)));
  if(!token||digest(token)!==device.sessionHash)return null;
  const employee=await db.employee.findFirst({where:{shop:device.shop,id:device.employeeId,packingEnabled:true},select:{id:true,name:true}});
  return employee?{shop:device.shop,employee,deviceId:device.id}:null;
}
export async function packingAdmin(identity){
  // Shop is derived ONLY from the approved device record, never a request parameter.
  const {admin}=await unauthenticated.admin(identity.shop);
  return admin;
}
export async function createPairing(shop,name){
  const code=randomBytes(10).toString("hex").toUpperCase();
  const expires=new Date(Date.now()+15*60*1000);
  await db.packingDevice.create({data:{shop,name,pairHash:digest(code),pairExpires:expires}});
  return {code:code.match(/.{1,5}/g).join("-"),expires};
}
export async function redeemPairing(raw){
  const code=String(raw||"").replace(/[\s-]/g,"").toUpperCase();
  if(!/^[A-F0-9]{20}$/.test(code))return null;
  const now=new Date();
  const token=randomToken();
  const result=await db.packingDevice.updateMany({where:{pairHash:digest(code),pairExpires:{gt:now},revokedAt:null,tokenHash:null},data:{tokenHash:digest(token),pairHash:null,pairExpires:null,lastSeenAt:now}});
  if(result.count!==1)return null;
  const headers=new Headers(noStoreHeaders());
  headers.append("Set-Cookie",await deviceCookie.serialize(token));
  headers.append("Set-Cookie",await sessionCookie.serialize("",{maxAge:0}));
  return headers;
}
export async function checkPackingPin(device,pin){
  if(!device||!validPin(pin))return {error:"Enter your 4-digit PIN."};
  // A short per-device request pace prevents automated guessing, without a lockout.
  const now=new Date();
  const attempt=await db.packingDevice.updateMany({where:{id:device.id,revokedAt:null,OR:[{lastPinAttemptAt:null},{lastPinAttemptAt:{lt:new Date(now.getTime()-1500)}}]},data:{lastPinAttemptAt:now}});
  if(!attempt.count)return {error:"Try again in a moment."};
  const employee=await db.employee.findFirst({where:{shop:device.shop,packingEnabled:true,packingPinKey:pinKey(device.shop,pin)},select:{id:true,packingPinHash:true}});
  if(!employee||!verifyPinHash(device.shop,pin,employee.packingPinHash))return {error:"Incorrect PIN."};
  return {employee,now};
}
export async function loginPacking(request,device,pin){
  const {employee,now,error}=await checkPackingPin(device,pin);
  if(error)return {error};
  const token=randomToken();
  try{
    const saved=await db.$transaction(async tx=>{
      const current=await tx.employee.findFirst({where:{shop:device.shop,id:employee.id,packingEnabled:true,packingPinHash:employee.packingPinHash},select:{id:true}});
      if(!current)return false;
      // One active session per employee, while allowing different operators at separate stations.
      await tx.packingDevice.updateMany({where:{shop:device.shop,employeeId:employee.id,id:{not:device.id}},data:{employeeId:null,sessionHash:null,sessionExpires:null}});
      const changed=await tx.packingDevice.updateMany({where:{id:device.id,revokedAt:null,tokenHash:device.tokenHash},data:{employeeId:employee.id,sessionHash:digest(token),sessionExpires:new Date(Date.now()+12*60*60*1000),lastSeenAt:now}});
      return changed.count===1;
    },{isolationLevel:"Serializable"});
    if(!saved)return {error:"Access changed. Please sign in again."};
  }catch(e){if(e.code==="P2034")return {error:"Please try signing in again."};throw e;}
  const headers=new Headers(noStoreHeaders());headers.append("Set-Cookie",await sessionCookie.serialize(token));
  return {headers};
}
export async function lockPacking(request,device){
  const identity=await packingIdentity(request,device);
  if(identity)await db.packingDevice.updateMany({where:{id:identity.deviceId,sessionHash:device.sessionHash},data:{employeeId:null,sessionHash:null,sessionExpires:null}});
  const headers=new Headers(noStoreHeaders());headers.append("Set-Cookie",await sessionCookie.serialize("",{maxAge:0}));return headers;
}
export async function setEmployeePin(shop,employeeId,pin){
  if(!validPin(pin))throw new Error("The PIN must contain exactly 4 digits.");
  const key=pinKey(shop,pin),hash=pinHash(shop,pin);
  await db.$transaction(async tx=>{
    const changed=await tx.employee.updateMany({where:{shop,id:employeeId},data:{packingPinKey:key,packingPinHash:hash,packingEnabled:true}});
    if(!changed.count)throw new Error("Employee not found.");
    await tx.packingDevice.updateMany({where:{shop,employeeId},data:{employeeId:null,sessionHash:null,sessionExpires:null}});
  });
}
export async function disableEmployeePacking(shop,employeeId){
  await db.$transaction(async tx=>{
    await tx.employee.updateMany({where:{shop,id:employeeId},data:{packingPinKey:null,packingPinHash:null,packingEnabled:false}});
    await tx.packingDevice.updateMany({where:{shop,employeeId},data:{employeeId:null,sessionHash:null,sessionExpires:null}});
  });
}
export async function revokePackingDevice(shop,id){
  await db.packingDevice.updateMany({where:{shop,id},data:{revokedAt:new Date(),tokenHash:null,pairHash:null,pairExpires:null,employeeId:null,sessionHash:null,sessionExpires:null}});
}
