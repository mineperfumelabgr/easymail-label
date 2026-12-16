// Production adapter: Render terminates TLS before forwarding HTTP to Node.
import express from "express";
import compression from "compression";
import morgan from "morgan";
import {createRequestHandler} from "@react-router/express";
import {fileURLToPath} from "node:url";
import {packingProxyHeaders} from "./server/packing-proxy.mjs";

process.env.NODE_ENV ||= "production";
const build=await import("./build/server/index.js");
const app=express();
app.disable("x-powered-by");
app.set("trust proxy",1);
app.use((req,res,next)=>{
  // Canonicalize ONLY the standalone station paths using our configured URL,
  // never using a client-supplied Origin to construct the request URL.
  const forwarded=packingProxyHeaders(req.path,process.env.SHOPIFY_APP_URL);
  if(forwarded)Object.assign(req.headers,forwarded);
  next();
});
app.use(compression());
const client=fileURLToPath(new URL("./build/client/",import.meta.url));
app.use("/assets",express.static(client+"assets",{immutable:true,maxAge:"1y"}));
app.use(express.static(client));
// Only PDF.js font/CMap/WASM resources; no customer PDFs or generic node_modules exposure.
for(const dir of ["cmaps","standard_fonts","wasm","iccs"]){
  app.use("/pdf-render-assets/v6.5.438/"+dir,express.static(fileURLToPath(new URL("./node_modules/pdfjs-dist/"+dir+"/",import.meta.url)),{immutable:true,maxAge:"1y"}));
}
app.use(express.static(fileURLToPath(new URL("./public/",import.meta.url)),{maxAge:"1h"}));
app.use(morgan("tiny"));
app.use(createRequestHandler({build,mode:process.env.NODE_ENV}));
const port=Number(process.env.PORT||3000);
const server=app.listen(port,"0.0.0.0",()=>console.log("Courier App listening on port "+port));
for(const signal of ["SIGTERM","SIGINT"])process.once(signal,()=>server.close());
