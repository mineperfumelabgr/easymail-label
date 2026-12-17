import {createPortal} from 'react-dom';
import {useEffect,useRef,useState} from 'react';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import '../styles/mobile-print.css';

export function MobilePrintDocuments({result}){
  const docs=[...(result.packing?[{name:'Packing slips',pdf:result.packing,}]:[]),...(result.pdf?[{name:result.documentName||'Voucher labels',pdf:result.pdf}]:[])];
  const [index,setIndex]=useState(0),[pages,setPages]=useState([]),[ready,setReady]=useState(false),[error,setError]=useState(''),[loaded,setLoaded]=useState(0);
  useEffect(()=>setIndex(0),[result.pdf,result.packing]);
  const doc=docs[index]||docs[0],printRoot=useRef(null);
  useEffect(()=>{
    let task,active=true;
    setPages([]);setLoaded(0);setReady(false);setError('');
    if(!doc)return;
    (async()=>{
      const lib=await import('pdfjs-dist/legacy/build/pdf.mjs');if(!active)return;
      lib.GlobalWorkerOptions.workerSrc=workerUrl;
      task=lib.getDocument({data:Uint8Array.from(atob(doc.pdf),c=>c.charCodeAt(0)),cMapUrl:'/pdf-render-assets/v6.5.438/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdf-render-assets/v6.5.438/standard_fonts/',wasmUrl:'/pdf-render-assets/v6.5.438/wasm/',iccUrl:'/pdf-render-assets/v6.5.438/iccs/',isEvalSupported:false,enableXfa:false});
      const pdf=await task.promise;
      if(!pdf.numPages||pdf.numPages>50)throw Error('This document is too large for the tablet preview. Use Share PDF to print all pages of the original file.');
      for(let n=1;n<=pdf.numPages;n++){
        if(!active)return;
        const page=await pdf.getPage(n),base=page.getViewport({scale:1});
        const viewport=page.getViewport({scale:Math.min(4,1200/base.width)}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        try{await page.render({canvasContext:canvas.getContext('2d'),viewport,background:'white'}).promise;if(active)setPages(all=>[...all,{src:canvas.toDataURL('image/png'),width:base.width,height:base.height}]);}
        finally{canvas.width=0;canvas.height=0;page.cleanup();}
      }
      if(active)setReady(true);
    })().catch(e=>{if(active)setError(e.message||'Could not display this PDF. Use Share PDF.');}).finally(()=>task?.destroy().catch(()=>{}));
    return ()=>{active=false;task?.destroy().catch(()=>{});};
  },[doc?.pdf]);
  const [url,setUrl]=useState('');
  useEffect(()=>{if(!doc)return;const u=URL.createObjectURL(new Blob([Uint8Array.from(atob(doc.pdf),c=>c.charCodeAt(0))],{type:'application/pdf'}));setUrl(u);return ()=>{URL.revokeObjectURL(u);document.body.classList.remove('mobile-document-printing');};},[doc?.pdf]);
  async function share(){
    try{const file=new File([Uint8Array.from(atob(doc.pdf),c=>c.charCodeAt(0))],'courier-document.pdf',{type:'application/pdf'});if(!navigator.canShare?.({files:[file]}))throw Error('Use Open original PDF, then select your print service.');await navigator.share({files:[file]});}catch(e){if(e.name!=='AbortError')setError(e.message);}
  }
  if(!doc)return null;
  return <section className="mobile-print-documents" aria-label="Android document printing">
    <div className="mobile-print-controls"><h2>{doc.name}</h2>
      {docs.length>1&&<label>Document<select value={index} onChange={e=>setIndex(Number(e.target.value))}>{docs.map((d,i)=><option key={i} value={i}>{d.name}</option>)}</select></label>}
      <p>Print with Android and choose FlashLabel or your configured printer. Nothing is printed automatically.</p>
      <button type="button" disabled={!ready||loaded!==pages.length} onClick={()=>{try{const images=printRoot.current?.querySelectorAll('img');if(!images?.length||[...images].some(img=>!img.complete||!img.naturalWidth)){setError('Wait until every preview page has loaded, then tap Print with Android.');return;}document.querySelectorAll('.mobile-active-print').forEach(node=>node.classList.remove('mobile-active-print'));printRoot.current?.classList.add('mobile-active-print');document.body.classList.add('mobile-document-printing');window.print();}catch(e){setError(e.message);}}}>Print with Android</button>
      <button type="button" onClick={share}>Share PDF / print service</button>
      {url&&<a href={url} target="_blank" rel="noreferrer">Open original PDF</a>}
      {!ready&&!error&&<p role="status">Preparing preview… {pages.length} page(s)</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    {pages.length>0&&createPortal(<div ref={printRoot} className="mobile-document-print-root">{pages.map((page,i)=><div className="mobile-print-sheet" key={i}><img src={page.src} alt={'Page '+(i+1)}/></div>)}</div>,document.body)}
    <div className="mobile-print-pages">{pages.map((page,i)=><div className="mobile-print-sheet" key={i} style={{aspectRatio:page.width+'/'+page.height}}><img src={page.src} alt={'Page '+(i+1)} onLoad={()=>setLoaded(n=>n+1)} onError={()=>setError('Preview image failed to load. Use Share PDF.')} /></div>)}</div>
  </section>;
}
