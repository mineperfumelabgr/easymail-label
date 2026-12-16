package gr.mineperfumelab.sppdiagnostic;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final UUID SPP=UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
    private static final int WIDTH=1200, HEIGHT=2040, MARGIN=24, PICK=32, PERM=33;
    private static final long FILE_LIMIT=20L*1024*1024;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private BluetoothAdapter adapter;
    private BluetoothDevice printer;
    private volatile BluetoothSocket socket;
    private File pdf;
    private TextView status, printerLabel, pdfLabel;
    private Button select, choose, connect, test, print;
    private boolean busy;

    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        BluetoothManager manager=(BluetoothManager)getSystemService(BLUETOOTH_SERVICE);
        adapter=manager==null?null:manager.getAdapter();
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);root.setPadding(28,38,28,28);
        TextView title=new TextView(this);title.setText("MINE • SPP print test");title.setTextSize(25);title.setTextColor(Color.BLACK);root.addView(title);
        TextView desc=new TextView(this);desc.setText("Direct Bluetooth Classic. 100 × 170 mm · 300 DPI. No internet, no Shopify changes.");desc.setTextSize(16);root.addView(desc);
        printerLabel=new TextView(this);printerLabel.setText("Printer: not selected");root.addView(printerLabel);
        select=button(root,"Choose paired VEVOR",v->selectPrinter());
        connect=button(root,"Connect via SPP",v->run("Connecting via Bluetooth Classic…",()->{ensureConnected();report("SPP connected. Ready to print.");}));
        test=button(root,"Print one short SPP test",v->run("Sending one short test…",()->{
            long t=SystemClock.elapsedRealtime();
            ensureConnected();byte[] bts=ascii("SIZE 100 mm,170 mm\r\nDIRECTION 1,0\r\nREFERENCE 0,0\r\nCLS\r\nTEXT 120,120,\"3\",0,2,2,\"MINE SPP TEST\"\r\nPRINT 1,1\r\n");
            send(bts);report(String.format(Locale.US,"Test sent in %.2fs. Check the physical print.",(SystemClock.elapsedRealtime()-t)/1000.0));
        }));
        pdfLabel=new TextView(this);pdfLabel.setText("PDF: not loaded");root.addView(pdfLabel);
        choose=button(root,"Choose shipping PDF",v->{Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT);i.setType("application/pdf");i.addCategory(Intent.CATEGORY_OPENABLE);startActivityForResult(i,PICK);});
        print=button(root,"Print PDF directly",v->startPrint());
        status=new TextView(this);status.setTextSize(17);status.setPadding(0,20,0,20);root.addView(status);
        ScrollView scroll=new ScrollView(this);scroll.addView(root);setContentView(scroll);
        updateButtons();
        receive(getIntent());
    }
    private Button button(LinearLayout parent,String text,android.view.View.OnClickListener click){Button btn=new Button(this);btn.setText(text);btn.setAllCaps(false);btn.setOnClickListener(click);parent.addView(btn);return btn;}
    private boolean permitted(){return Build.VERSION.SDK_INT<31||checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED;}
    private void selectPrinter(){
        if(busy)return;
        if(!permitted()){requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT},PERM);return;}
        if(adapter==null||!adapter.isEnabled()){report("Turn on Bluetooth in Android settings.");return;}
        ArrayList<BluetoothDevice> devices=new ArrayList<>();
        ArrayList<String> names=new ArrayList<>();
        for(BluetoothDevice d:adapter.getBondedDevices()){
            String name=d.getName();
            if(name!=null&&name.toUpperCase(Locale.ROOT).startsWith("Y468BT")&&!name.toUpperCase(Locale.ROOT).endsWith("-LE")&&d.getType()!=BluetoothDevice.DEVICE_TYPE_LE){devices.add(d);names.add(name+" · "+d.getAddress());}
        }
        if(devices.isEmpty()){report("No paired Classic Y468BT found. In Android Bluetooth settings pair Y468BT without -LE, PIN 0000 if requested.");return;}
        new AlertDialog.Builder(this).setTitle("Paired VEVOR (Classic)").setItems(names.toArray(new String[0]),(d,n)->{
            closeSocket();printer=devices.get(n);printerLabel.setText("Printer: "+names.get(n));report("Printer selected.");updateButtons();
        }).show();
    }
    @Override public void onRequestPermissionsResult(int r,String[] p,int[] g){super.onRequestPermissionsResult(r,p,g);if(r==PERM&&g.length>0&&g[0]==PackageManager.PERMISSION_GRANTED)selectPrinter();}
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);setIntent(i);receive(i);}
    private void receive(Intent i){
        if(i==null||!Intent.ACTION_SEND.equals(i.getAction())||!"application/pdf".equals(i.getType()))return;
        Uri uri=i.getParcelableExtra(Intent.EXTRA_STREAM);
        if(uri!=null)load(uri);
    }
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request==PICK&&result==RESULT_OK&&data!=null&&data.getData()!=null)load(data.getData());}
    private void load(Uri uri){
        if(!"content".equals(uri.getScheme())){report("Only local shared PDF documents are accepted.");return;}
        run("Loading PDF locally…",()->{
            File f=File.createTempFile("label-",".pdf",getCacheDir());
            try(InputStream in=getContentResolver().openInputStream(uri);FileOutputStream out=new FileOutputStream(f)){
                if(in==null)throw new IOException("Unable to read PDF");
                byte[] buf=new byte[32768];int n;long size=0;
                while((n=in.read(buf))!=-1){size+=n;if(size>FILE_LIMIT)throw new IOException("PDF is too large.");out.write(buf,0,n);}
            }catch(Exception e){f.delete();throw e;}
            try(ParcelFileDescriptor fd=ParcelFileDescriptor.open(f,ParcelFileDescriptor.MODE_READ_ONLY);PdfRenderer renderer=new PdfRenderer(fd)){
                if(renderer.getPageCount()<1||renderer.getPageCount()>20)throw new IOException("Expected 1–20 label pages.");
            }catch(Exception e){f.delete();throw e;}
            if(pdf!=null)pdf.delete();pdf=f;
            runOnUiThread(()->pdfLabel.setText("PDF: loaded · "+String.format(Locale.US,"%.1f KB",f.length()/1024.0)));
            report("PDF loaded. Select the paired printer and print.");
        });
    }
    private interface Job{void run()throws Exception;}
    private void run(String message,Job job){
        if(busy)return;busy=true;updateButtons();report(message);
        worker.execute(()->{try{job.run();}catch(Exception e){closeSocket();report("Error: "+e.getMessage()+". If printing started, check the label and power-cycle the printer before retrying.");}finally{runOnUiThread(()->{busy=false;updateButtons();});}});
    }
    private void report(String s){runOnUiThread(()->status.setText(s));}
    private void updateButtons(){select.setEnabled(!busy);choose.setEnabled(!busy);connect.setEnabled(!busy&&printer!=null);test.setEnabled(!busy&&printer!=null);print.setEnabled(!busy&&printer!=null&&pdf!=null);}
    private void ensureConnected()throws IOException{
        if(!permitted())throw new IOException("Bluetooth permission required");
        if(printer==null)throw new IOException("Choose paired VEVOR first");
        if(socket!=null&&socket.isConnected())return;
        closeSocket();
        BluetoothSocket next=printer.createRfcommSocketToServiceRecord(SPP);
        socket=next;
        try{next.connect();}catch(IOException e){closeSocket();throw new IOException("SPP connection failed: "+e.getMessage(),e);}
    }
    private void closeSocket(){BluetoothSocket old=socket;socket=null;if(old!=null)try{old.close();}catch(IOException ignored){}}
    private void send(byte[] b)throws IOException{
        BluetoothSocket current=socket;
        if(current==null||!current.isConnected())throw new IOException("SPP not connected");
        OutputStream out=current.getOutputStream();
        // RFCOMM is a stream. The Bluetooth stack handles segmentation.
        // No app-layer ACK per packet or BLE pacing.
        out.write(b);out.flush();
    }
    private void startPrint(){
        if(pdf==null||printer==null)return;
        run("Preparing 300 DPI PDF…",()->{
            long begin=SystemClock.elapsedRealtime();
            ArrayList<byte[]> jobs=new ArrayList<>();
            try(ParcelFileDescriptor fd=ParcelFileDescriptor.open(pdf,ParcelFileDescriptor.MODE_READ_ONLY);PdfRenderer renderer=new PdfRenderer(fd)){
                for(int i=0;i<renderer.getPageCount();i++)try(PdfRenderer.Page page=renderer.openPage(i)){
                    Bitmap bitmap=Bitmap.createBitmap(WIDTH,HEIGHT,Bitmap.Config.ARGB_8888);
                    try{
                        bitmap.eraseColor(Color.WHITE);
                        float pw=page.getWidth(),ph=page.getHeight(),w=WIDTH-2*MARGIN,h=HEIGHT-2*MARGIN;
                        float normal=Math.min(w/pw,h/ph),rotated=Math.min(w/ph,h/pw);
                        boolean turn=rotated>normal*1.01f;float scale=turn?rotated:normal;
                        Matrix transform=new Matrix();
                        if(turn){
                            transform.setRotate(90);transform.postTranslate(ph,0);
                        }
                        transform.postScale(scale,scale);
                        transform.postTranslate((WIDTH-(turn?ph:pw)*scale)/2,(HEIGHT-(turn?pw:ph)*scale)/2);
                        page.render(bitmap,null,transform,PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
                        jobs.add(encode(bitmap));
                    }finally{bitmap.recycle();}
                }
            }
            long prepared=SystemClock.elapsedRealtime();report("Connecting via Bluetooth Classic…");
            ensureConnected();
            long start=SystemClock.elapsedRealtime();int bytes=0;
            for(byte[] b:jobs){report("Sending "+String.format(Locale.US,"%.1f KB",b.length/1024.0)+" via SPP…");send(b);bytes+=b.length;}
            long finish=SystemClock.elapsedRealtime();
            report(String.format(Locale.US,"%d label(s) sent • %.1f KB\nPrepare %.2fs • connect %.2fs • SPP write %.2fs\nCheck the entire physical label and scan its barcode.",jobs.size(),bytes/1024.0,(prepared-begin)/1000.0,(start-prepared)/1000.0,(finish-start)/1000.0));
        });
    }
    private static byte[] ascii(String s){return s.getBytes(StandardCharsets.US_ASCII);}
    private static void write(ByteArrayOutputStream out,byte[] b){out.write(b,0,b.length);}
    private static boolean ink(byte[] px,int stride,int x,int y){return (px[y*stride+(x>>3)]&(128>>(x&7)))==0;}
    private static class Run{int x,y,w,h=1;Run(int x,int y,int w){this.x=x;this.y=y;this.w=w;}}
    private static byte[] region(byte[] px,int stride,int top,int bottom,int left,int right){
        int x0=right+1,x1=-1,y0=bottom,y1=-1;
        for(int y=top;y<bottom;y++)for(int x=left;x<=right;x++)if(px[y*stride+x]!=(byte)255){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
        if(x1<x0)return new byte[0];
        int w=x1-x0+1,h=y1-y0+1;
        byte[] header=ascii("BITMAP "+(x0*8)+","+y0+","+w+","+h+",0,");
        int budget=header.length+w*h+2;
        ByteArrayOutputStream bars=new ByteArrayOutputStream();
        Map<Integer,Run> active=new HashMap<>();
        boolean smaller=true;
        for(int y=y0;y<=y1&&smaller;y++){
            Map<Integer,Run> next=new HashMap<>();int x=x0*8,stop=(x1+1)*8;
            while(x<stop){
                if(!ink(px,stride,x,y)){x++;continue;}
                int r=x+1;while(r<stop&&ink(px,stride,r,y))r++;
                int key=x*65536+r-x;Run run=active.remove(key);
                if(run==null)run=new Run(x,y,r-x);else run.h++;
                next.put(key,run);x=r;
            }
            for(Run run:active.values())write(bars,ascii("BAR "+run.x+","+run.y+","+run.w+","+run.h+"\r\n"));
            smaller=bars.size()<budget;active=next;
        }
        if(smaller){
            for(Run run:active.values())write(bars,ascii("BAR "+run.x+","+run.y+","+run.w+","+run.h+"\r\n"));
            if(bars.size()<budget)return bars.toByteArray();
        }
        ByteArrayOutputStream bitmap=new ByteArrayOutputStream(budget);write(bitmap,header);
        for(int y=y0;y<=y1;y++)bitmap.write(px,y*stride+x0,w);
        write(bitmap,ascii("\r\n"));return bitmap.toByteArray();
    }
    private static byte[] encode(Bitmap input)throws IOException{
        int stride=WIDTH/8;byte[] px=new byte[stride*HEIGHT];Arrays.fill(px,(byte)255);int[] row=new int[WIDTH];int inkDots=0;
        for(int y=0;y<HEIGHT;y++){
            input.getPixels(row,0,WIDTH,0,y,WIDTH,1);
            for(int x=0;x<WIDTH;x++){
                int c=row[x],luma=(Color.red(c)*299+Color.green(c)*587+Color.blue(c)*114)/1000;
                if((luma*Color.alpha(c)+255*(255-Color.alpha(c)))/255<150){px[y*stride+(x>>3)]&=(byte)~(128>>(x&7));inkDots++;}
            }
        }
        if(inkDots==0)throw new IOException("Blank PDF raster; no print sent.");
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        write(out,ascii("SIZE 100 mm,170 mm\r\nDIRECTION 1,0\r\nREFERENCE 0,0\r\nCLS\r\n"));
        for(int y=0;y<HEIGHT;y+=128){
            int end=Math.min(HEIGHT,y+128);
            byte[] best=region(px,stride,y,end,0,stride-1);
            for(int step:new int[]{16,32,64}){
                ByteArrayOutputStream split=new ByteArrayOutputStream();
                for(int left=0;left<stride;left+=step){write(split,region(px,stride,y,end,left,Math.min(stride-1,left+step-1)));if(split.size()>=best.length)break;}
                if(split.size()<best.length)best=split.toByteArray();
            }
            write(out,best);
        }
        write(out,ascii("PRINT 1,1\r\n"));return out.toByteArray();
    }
    @Override protected void onDestroy(){closeSocket();worker.shutdownNow();if(pdf!=null)pdf.delete();super.onDestroy();}
}
