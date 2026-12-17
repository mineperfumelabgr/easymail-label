package gr.mineperfumelab.brother;
import android.app.Activity;
import android.content.Intent;
import android.graphics.*;
import android.graphics.pdf.*;
import android.os.*;
import android.widget.*;
import java.io.*;
import java.net.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

public class MainActivity extends Activity {
 static final String IP="192.168.2.9", PATH=IP+":631/ipp/print";
 static final int W=4960,H=7016;
 TextView status; Button test; boolean busy;
 public void onCreate(Bundle b){
  super.onCreate(b);
  LinearLayout box=new LinearLayout(this); box.setOrientation(1); box.setPadding(48,80,48,32);
  status=new TextView(this); status.setTextSize(20); status.setText("MINE • Brother HL-L2400DW\nWi-Fi · "+IP+" · A4 · 600 dpi");
  test=new Button(this); test.setText("Print one A4 test page"); test.setOnClickListener(v->start(null));
  box.addView(status);box.addView(test);setContentView(box);
  if(b==null) receive(getIntent());
 }
 protected void onNewIntent(Intent i){super.onNewIntent(i);receive(i);}
 void receive(Intent i){
  if(i.getData()==null)return;
  String key=i.getData().getQueryParameter("key");
  if(key!=null&&key.matches("[0-9a-f]{48}"))start(key);
 }
 void show(String s){runOnUiThread(()->status.setText(s));}
 void start(String key){
  if(busy)return;
  busy=true;test.setEnabled(false);test.setVisibility(key==null?0:8);
  getWindow().addFlags(128);
  new Thread(()->{
   File pdf=null,job=null; boolean sending=false;
   try{
    show("Checking Brother…");
    byte[] info=ipp(null);
    String caps=new String(info,StandardCharsets.ISO_8859_1);
    if(!caps.contains("HL-L2400DW")||!caps.contains("image/pwg-raster"))throw new IOException("Check Brother model and IP address");
    pdf=File.createTempFile("acs",".pdf",getCacheDir());
    if(key==null) sample(pdf); else {show("Receiving ACS list…");download(key,pdf);}
    job=File.createTempFile("print",".pwg",getCacheDir());
    raster(pdf,job);
    show("Sending A4 to Brother…"); sending=true; ipp(job);
    runOnUiThread(()->{
     status.setText("Brother accepted the job. Check the paper.");
     if(key!=null){Toast.makeText(this,"A4 sent to Brother",Toast.LENGTH_LONG).show();finish();}
    });
   }catch(Exception e){show((sending?"Check printer before retrying. ":"Not sent. ")+e.getMessage()+"\nReturn to Daily Handover for the original PDF.");}
   finally{
    if(pdf!=null)pdf.delete();if(job!=null)job.delete();
    runOnUiThread(()->{busy=false;test.setEnabled(true);getWindow().clearFlags(128);});
   }
  }).start();
 }
 static HttpURLConnection post(String url,String mime,long size)throws Exception{
  HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection(Proxy.NO_PROXY);
  c.setInstanceFollowRedirects(false);c.setConnectTimeout(6000);c.setReadTimeout(30000);
  c.setDoOutput(true);c.setRequestMethod("POST");c.setRequestProperty("Content-Type",mime);c.setFixedLengthStreamingMode(size);return c;
 }
 static void copy(InputStream in,OutputStream out,long max)throws Exception{
  try(in){byte[] buf=new byte[32768];int n;while((n=in.read(buf))!=-1){if((max-=n)<0)throw new IOException("Size limit");out.write(buf,0,n);}}
 }
 void download(String key,File pdf)throws Exception{
  for(int n=0;n<40;n++){
   HttpURLConnection c=post("https://easymail-label.onrender.com/packing-acs-list","text/plain",48);
   try{
    try(OutputStream out=c.getOutputStream()){out.write(key.getBytes(StandardCharsets.US_ASCII));}
    int code=c.getResponseCode();
    if(code==200&&"application/pdf".equals(c.getContentType())){
     try(OutputStream out=new FileOutputStream(pdf)){copy(c.getInputStream(),out,16777216);}return;
    }
    if(code!=202)throw new IOException("ACS unavailable ("+code+")");
   }finally{c.disconnect();}
   Thread.sleep(700);
  }
  throw new IOException("List expired or unavailable");
 }
 static void attr(DataOutputStream d,int tag,String name,String value)throws Exception{d.writeByte(tag);d.writeUTF(name);d.writeUTF(value);}
 static byte[] ipp(File file)throws Exception{
  ByteArrayOutputStream buf=new ByteArrayOutputStream();DataOutputStream d=new DataOutputStream(buf);
  d.writeShort(0x101);d.writeShort(file==null?11:2);d.writeInt(1);d.writeByte(1);
  attr(d,71,"attributes-charset","utf-8");attr(d,72,"attributes-natural-language","en");attr(d,69,"printer-uri","ipp://"+PATH);
  if(file!=null){
   attr(d,66,"job-name","MINE A4");attr(d,73,"document-format","image/pwg-raster");
   d.writeByte(2);attr(d,68,"media","iso_a4_210x297mm");attr(d,68,"sides","one-sided");
  }
  d.writeByte(3);
  HttpURLConnection c=post("http://"+PATH,"application/ipp",buf.size()+(file==null?0:file.length()));
  try{
   try(OutputStream out=c.getOutputStream()){buf.writeTo(out);if(file!=null)copy(new FileInputStream(file),out,file.length());}
   buf.reset();copy(c.getInputStream(),buf,1048576);byte[] b=buf.toByteArray();
   if(b.length<9||b[0]!=1&&b[0]!=2||b[2]!=0||ByteBuffer.wrap(b).getInt(4)!=1)throw new IOException("Invalid or rejected IPP response");
   return b;
  }finally{c.disconnect();}
 }
 static void sample(File f)throws Exception{
  PdfDocument doc=new PdfDocument();try(OutputStream out=new FileOutputStream(f)){
   PdfDocument.Page p=doc.startPage(new PdfDocument.PageInfo.Builder(595,842,1).create());
   Canvas c=p.getCanvas();Paint pen=new Paint();pen.setTextSize(22);c.drawText("MINE   /   Brother A4",45,80,pen);
   pen.setTextSize(14);c.drawText("HL-L2400DW    •    600 dpi    •    Wi-Fi test",45,110,pen);
   c.drawText("End of page    /    1 of 1",45,790,pen);pen.setStyle(Paint.Style.STROKE);c.drawRect(25,25,570,817,pen);
   doc.finishPage(p);doc.writeTo(out);
  }finally{doc.close();}
 }
 static byte[] header(int count){
  ByteBuffer h=ByteBuffer.allocate(1796);h.put("PwgRaster".getBytes(StandardCharsets.US_ASCII));
  h.putInt(276,600).putInt(280,600).putInt(340,1).putInt(352,595).putInt(356,842);
  h.putInt(372,W).putInt(376,H).putInt(384,8).putInt(388,8).putInt(392,W).putInt(400,18).putInt(420,1);
  h.putInt(452,count).putInt(456,1).putInt(460,1).putInt(472,W).putInt(476,H).putInt(484,-1);
  h.position(1732);h.put("iso_a4_210x297mm".getBytes(StandardCharsets.US_ASCII));return h.array();
 }
 static void row(OutputStream out,byte[] line,int repeat)throws Exception{
  out.write(repeat-1);
  for(int x=0;x<W;){
   int i=x++;while(x<W&&x-i<128&&line[x]==line[i])x++;
   if(x-i>1){out.write(x-i-1);out.write(line[i]);}
   else{
    while(x<W&&x-i<128&&(x+1==W||line[x]!=line[x+1]))x++;
    out.write(x-i==1?0:257-(x-i));out.write(line,i,x-i);
   }
  }
 }
 void raster(File pdf,File file)throws Exception{
  try(ParcelFileDescriptor fd=ParcelFileDescriptor.open(pdf,ParcelFileDescriptor.MODE_READ_ONLY);
      PdfRenderer doc=new PdfRenderer(fd);OutputStream out=new BufferedOutputStream(new FileOutputStream(file),65536)){
   int count=doc.getPageCount();if(count<1||count>50)throw new IOException("Check PDF page count");
   out.write(new byte[]{82,97,83,50});
   Bitmap band=Bitmap.createBitmap(W,512,Bitmap.Config.ARGB_8888);
   int[] pixels=new int[W];byte[] last=new byte[W],line=new byte[W];
   for(int i=0;i<count;i++)try(PdfRenderer.Page page=doc.openPage(i)){
    show("Preparing A4 "+(i+1)+" / "+count);out.write(header(count));
    int w=page.getWidth(),h=page.getHeight(),repeat=0;
    boolean rotate=w>h;float s=Math.min((W-240f)/Math.min(w,h),(H-240f)/Math.max(w,h));
    for(int y=0;y<H;y+=512){
     Matrix m=new Matrix();m.setTranslate(-w/2f,-h/2f);if(rotate)m.postRotate(90);m.postScale(s,s);m.postTranslate(W/2f,H/2f-y);
     band.eraseColor(Color.WHITE);page.render(band,null,m,PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
     for(int j=0;j<512&&y+j<H;j++){
      band.getPixels(pixels,0,W,0,j,W,1);
      for(int k=0;k<W;k++){int p=pixels[k];line[k]=(byte)((77*Color.red(p)+150*Color.green(p)+29*Color.blue(p))>>8);}
      if(repeat>0&&repeat<256&&Arrays.equals(last,line)){repeat++;continue;}
      if(repeat>0)row(out,last,repeat);
      byte[] swap=last;last=line;line=swap;repeat=1;
     }
    }
    row(out,last,repeat);
   }
   band.recycle();
  }
 }
}
