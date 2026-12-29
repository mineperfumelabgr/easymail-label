import test from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {createElement as h} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {createRequire} from "node:module";
const bundle=await build({entryPoints:["app/components/ScanSequence.jsx"],bundle:true,format:"cjs",platform:"node",jsx:"automatic",external:["react"],loader:{".css":"empty"},write:false});
const mod={exports:{}};
new Function("require","module",bundle.outputFiles[0].text)(createRequire(import.meta.url),mod);
const items=["Corium","Vesevo","Oud"].map((title,id)=>({title,id,quantity:id?1:2,variantTitle:"20 ml",image:"/image"+id}));
function render(activeId,counts,rows=items){
 return renderToStaticMarkup(h(mod.exports.default,{items:rows,activeId,counts,language:"el"},h("input",{id:"scan"})));
}
test("a single line leaves the scanner full width",()=>{
 assert.equal(render(0,{},items.slice(0,1)),'<input id="scan"/>');
});
test("the list tracks units, highlights only the active product and retains completed products",()=>{
 const html=render(0,{0:1});
 assert.match(html,/Τώρα.*1 \/ 2.*Corium.*Επόμενο.*Vesevo/);
 assert.equal(html.match(/aria-current="step"/g).length,1);
 const next=render(1,{0:2});
 assert.match(next,/✓.*Corium.*Τώρα.*Vesevo.*Επόμενο.*Oud/);
 assert.equal(next.match(/<img /g).length,3);
 assert.equal(next.match(/<input /g).length,1);
 assert.doesNotMatch(next,/<button/);
});
test("classic order expands identical units and follows the second scan",()=>{
 const html=renderToStaticMarkup(h(mod.exports.default,{items:items.slice(0,1),activeId:0,counts:{0:1},language:"el",perUnit:true}));
 assert.match(html,/✓.*1 \/ 2.*Corium.*Τώρα.*2 \/ 2.*Corium/);
 assert.equal(html.match(/<img /g).length,2);
});
test("queue mode renders only the active product panel",()=>{
 const html=renderToStaticMarkup(h(mod.exports.default,{panelOnly:true,perUnit:true,items,counts:{0:1},activeId:0,language:"el"}));
 assert.match(html,/Τώρα.*2 \/ 2.*Corium/);
 assert.doesNotMatch(html,/scan-sequence-work/);
});
