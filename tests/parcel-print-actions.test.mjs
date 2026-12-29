import test from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {createRequire} from "node:module";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement as h} from "react";
const out=await build({entryPoints:["app/components/ParcelPrintActions.jsx"],bundle:true,format:"cjs",platform:"node",jsx:"automatic",external:["react"],write:false});
const mod={exports:{}};
new Function("require","module",out.outputFiles[0].text)(createRequire(import.meta.url),mod);
const Actions=mod.exports.default;
test("only the combined first print appears before an attempt",()=>{
 const html=renderToStaticMarkup(h(Actions,{attempted:false}));
 assert.equal(html.match(/<button/g).length,1);
 assert.doesNotMatch(html,/Reprint/);
});
test("three separate reprints and no duplicate first action",()=>{
 const calls=[];
 const tree=Actions({attempted:true,send:a=>calls.push(a),retryQR:()=>calls.push("qr")});
 const [group,both]=tree.props.children;
 for(const button of [...group.props.children,both])button.props.onClick();
 assert.deepEqual(calls,["reprint","qr","combined"]);
 const html=renderToStaticMarkup(h(Actions,{attempted:true,el:true,disabled:true}));
 assert.equal(html.match(/disabled=/g).length,3);
});
