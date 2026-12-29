// Coordinates in mm on the 170 x 100 landscape face. Rotate once for the 100 mm head.
export function combinedFace(acs,qr,output,dpm){
  function ink(canvas,from=0,to=canvas.height){
    const w=canvas.width,h=to-from;
    const rgba=canvas.getContext("2d").getImageData(0,from,w,h).data;
    let left=w,right=-1,top=h,bottom=-1;
    const lines=new Uint8Array(h);
    for(let i=0;i<rgba.length;i+=4){
      if(rgba[i]+rgba[i+1]+rgba[i+2]>645||rgba[i+3]<80)continue;
      const n=i/4,x=n%w,y=Math.floor(n/w);
      lines[y]=1;
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    return right<0?null:{x:left,y:top+from,w:right-left+1,h:bottom-top+1,lines};
  }
  const a=ink(acs),all=ink(qr);
  if(!a||!all||a.w/a.h<1.6||a.w/a.h>2)return false;
  // Separate the square code from the caption only along a fully blank band.
  let split=all.y;
  while(split<qr.height&&all.lines[split])split++;
  if(split>=qr.height-1)return false;
  const code=ink(qr,0,split),caption=ink(qr,split);
  if(!caption||Math.abs(code.w/code.h-1)>.025||caption.h>code.h*.32||caption.w>code.w*1.5)return false;
  const ctx=output.getContext("2d");
  ctx.save();
  ctx.fillStyle="#fff";ctx.fillRect(0,0,output.width,output.height);
  ctx.translate(0,output.height);ctx.rotate(-Math.PI/2);
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
  function place(src,box,x,y,width){
    const w=Math.round(width*dpm),h=Math.round(w*box.h/box.w);
    ctx.drawImage(src,box.x,box.y,box.w,box.h,Math.round(x*dpm),Math.round(y*dpm-h/2),w,h);
  }
  place(acs,a,2,50,138);
  place(qr,code,142,46,26);
  place(qr,caption,142,64,26);
  ctx.restore();
  return true;
}
