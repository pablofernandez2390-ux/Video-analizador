package uy.investigacionvideos.app;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.view.PixelCopy;
import android.webkit.WebView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;

/**
 * Dos funciones nativas que una página web sola no puede hacer:
 *  1) capturar(): sacar una foto de la zona de pantalla donde está el video (el iframe de YouTube
 *     es de otro sitio y el navegador no deja leerlo con JavaScript).
 *  2) recibir lo que otras apps comparten (enlaces e imágenes) mediante el menú Compartir de Android.
 */
@CapacitorPlugin(name = "InvVideo")
public class InvVideoPlugin extends Plugin {

    private static final int MAX_IMAGENES = 8;
    private static final int MAX_BYTES = 12 * 1024 * 1024;

    private JSObject pendiente = null;

    @Override
    public void load() {
        // Arranque en frío: la app se abrió desde el menú Compartir
        Activity act = getActivity();
        if (act != null) {
            JSObject o = leerIntent(act.getIntent());
            if (o != null) {
                pendiente = o;
                act.getIntent().setAction(Intent.ACTION_MAIN);
            }
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        // La app ya estaba abierta y llega otro "compartir"
        JSObject o = leerIntent(intent);
        if (o != null) {
            intent.setAction(Intent.ACTION_MAIN);
            notifyListeners("compartido", o);
        }
    }

    @PluginMethod
    public void compartidoPendiente(PluginCall call) {
        JSObject o = pendiente;
        pendiente = null;
        call.resolve(o != null ? o : new JSObject());
    }

    /* ------------------------------------------------------------------ */
    /* Captura de la zona del video                                        */
    /* ------------------------------------------------------------------ */
    @PluginMethod
    public void capturar(final PluginCall call) {
        final Activity act = getActivity();
        final WebView wv = getBridge().getWebView();
        if (act == null || wv == null) {
            call.reject("No hay pantalla disponible.");
            return;
        }
        final double x = num(call.getDouble("x", 0.0));
        final double y = num(call.getDouble("y", 0.0));
        final double w = num(call.getDouble("w", 0.0));
        final double h = num(call.getDouble("h", 0.0));
        final double dpr = Math.max(0.5, num(call.getDouble("dpr", 1.0)));

        act.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    int[] loc = new int[2];
                    wv.getLocationInWindow(loc);
                    int winW = act.getWindow().getDecorView().getWidth();
                    int winH = act.getWindow().getDecorView().getHeight();
                    int left = loc[0] + (int) Math.round(x * dpr);
                    int top = loc[1] + (int) Math.round(y * dpr);
                    int right = left + (int) Math.round(w * dpr);
                    int bottom = top + (int) Math.round(h * dpr);
                    left = Math.max(0, left);
                    top = Math.max(0, top);
                    right = Math.min(winW, right);
                    bottom = Math.min(winH, bottom);
                    final int ancho = right - left;
                    final int alto = bottom - top;
                    if (ancho < 8 || alto < 8) {
                        call.reject("El video no está visible en pantalla.");
                        return;
                    }
                    final Bitmap bmp = Bitmap.createBitmap(ancho, alto, Bitmap.Config.ARGB_8888);
                    if (Build.VERSION.SDK_INT >= 26) {
                        PixelCopy.request(act.getWindow(), new Rect(left, top, right, bottom), bmp,
                            new PixelCopy.OnPixelCopyFinishedListener() {
                                @Override
                                public void onPixelCopyFinished(int resultado) {
                                    if (resultado == PixelCopy.SUCCESS) {
                                        entregar(call, bmp);
                                    } else {
                                        call.reject("Android no pudo copiar la pantalla (código " + resultado + ").");
                                    }
                                }
                            },
                            new Handler(Looper.getMainLooper()));
                    } else {
                        // Android 7: método antiguo (el video puede salir negro)
                        Bitmap total = Bitmap.createBitmap(wv.getWidth(), wv.getHeight(), Bitmap.Config.ARGB_8888);
                        wv.draw(new Canvas(total));
                        int l2 = Math.max(0, left - loc[0]);
                        int t2 = Math.max(0, top - loc[1]);
                        int w2 = Math.min(ancho, total.getWidth() - l2);
                        int h2 = Math.min(alto, total.getHeight() - t2);
                        Bitmap rec = Bitmap.createBitmap(total, l2, t2, w2, h2);
                        entregar(call, rec);
                    }
                } catch (Throwable t) {
                    call.reject("No se pudo capturar: " + t.getMessage());
                }
            }
        });
    }

    private void entregar(PluginCall call, Bitmap bmp) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 92, out);
            JSObject r = new JSObject();
            r.put("base64", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
            r.put("mime", "image/jpeg");
            r.put("w", bmp.getWidth());
            r.put("h", bmp.getHeight());
            // Aviso si la imagen salió completamente negra (video protegido o no compuesto)
            r.put("negra", esNegra(bmp));
            call.resolve(r);
        } catch (Throwable t) {
            call.reject("No se pudo guardar la captura: " + t.getMessage());
        }
    }

    private boolean esNegra(Bitmap b) {
        int pasoX = Math.max(1, b.getWidth() / 12);
        int pasoY = Math.max(1, b.getHeight() / 12);
        for (int yy = 0; yy < b.getHeight(); yy += pasoY) {
            for (int xx = 0; xx < b.getWidth(); xx += pasoX) {
                int p = b.getPixel(xx, yy);
                if (Color.red(p) > 12 || Color.green(p) > 12 || Color.blue(p) > 12) return false;
            }
        }
        return true;
    }

    private double num(Double d) {
        return d == null ? 0.0 : d.doubleValue();
    }

    /* ------------------------------------------------------------------ */
    /* Recibir lo compartido desde otras apps                              */
    /* ------------------------------------------------------------------ */
    private JSObject leerIntent(Intent it) {
        if (it == null) return null;
        String accion = it.getAction();
        if (!Intent.ACTION_SEND.equals(accion) && !Intent.ACTION_SEND_MULTIPLE.equals(accion)) return null;

        JSObject o = new JSObject();
        String texto = it.getStringExtra(Intent.EXTRA_TEXT);
        String asunto = it.getStringExtra(Intent.EXTRA_SUBJECT);
        if (asunto == null) asunto = it.getStringExtra(Intent.EXTRA_TITLE);
        o.put("text", texto == null ? "" : texto);
        o.put("title", asunto == null ? "" : asunto);

        ArrayList<Uri> uris = new ArrayList<Uri>();
        if (Intent.ACTION_SEND.equals(accion)) {
            Uri u;
            if (Build.VERSION.SDK_INT >= 33) u = it.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            else u = it.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else {
            ArrayList<Uri> l;
            if (Build.VERSION.SDK_INT >= 33) l = it.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
            else l = it.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        }

        JSArray imagenes = new JSArray();
        int n = 0;
        for (Uri u : uris) {
            if (n >= MAX_IMAGENES) break;
            try {
                String mime = getContext().getContentResolver().getType(u);
                if (mime != null && !mime.startsWith("image/")) continue;
                InputStream in = getContext().getContentResolver().openInputStream(u);
                if (in == null) continue;
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] tmp = new byte[16384];
                int leidos;
                boolean demasiado = false;
                while ((leidos = in.read(tmp)) != -1) {
                    buf.write(tmp, 0, leidos);
                    if (buf.size() > MAX_BYTES) { demasiado = true; break; }
                }
                in.close();
                if (demasiado) continue;
                JSObject img = new JSObject();
                img.put("name", nombreDe(u));
                img.put("mime", mime == null ? "image/jpeg" : mime);
                img.put("base64", Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP));
                imagenes.put(img);
                n++;
            } catch (Throwable t) {
                // si una imagen falla, seguimos con las demás
            }
        }
        o.put("images", imagenes);
        return o;
    }

    private String nombreDe(Uri u) {
        String nombre = "captura";
        try {
            Cursor c = getContext().getContentResolver().query(u, null, null, null, null);
            if (c != null) {
                try {
                    int ix = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (ix >= 0 && c.moveToFirst()) {
                        String s = c.getString(ix);
                        if (s != null && s.length() > 0) nombre = s;
                    }
                } finally {
                    c.close();
                }
            }
        } catch (Throwable t) {
            // nada
        }
        return nombre;
    }
}
