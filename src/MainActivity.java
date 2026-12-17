package com.gphotos.swipe;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
    // Единая точка конфига: адрес лог-сервера на Mac (см. res/raw/swipe.js, localStorage 'gs_log_target')
    static final boolean DEBUG = true; // WebView-отладка через chrome://inspect — выключить в релизе
    private WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW); // живая доставка логов на http://192.168.0.55:8799
        WebView.setWebContentsDebuggingEnabled(DEBUG);
        // иммерсивный режим: статус-бар скрыт, панель приложения прилипает к низу экрана и сливается с фоном
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
            getWindow().setNavigationBarColor(android.graphics.Color.TRANSPARENT);
            getWindow().setNavigationBarDividerColor(android.graphics.Color.TRANSPARENT);
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().getInsetsController().hide(android.view.WindowInsets.Type.statusBars() | android.view.WindowInsets.Type.navigationBars());
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
                android.view.View.SYSTEM_UI_FLAG_FULLSCREEN |
                android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE |
                android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
        }
        web.setWebViewClient(new GsClient(this));
        web.addJavascriptInterface(new Bridge(this), "AndroidSwipe");
        web.setDownloadListener(new GsDownload(this));
        web.loadUrl("https://photos.google.com/");
    }

    static class GsDownload implements android.webkit.DownloadListener {
        final MainActivity act;
        GsDownload(MainActivity a) { act = a; }
        @Override
        public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimeType, long contentLength) {
            java.io.File dir = act.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS);
            if (dir == null) dir = act.getFilesDir();
            java.io.File out = new java.io.File(dir, "gphotos-swipe-logs.txt");
            try {
                java.net.URLConnection con = new java.net.URL(url).openConnection();
                con.setReadTimeout(15000);
                try (java.io.InputStream in = con.getInputStream();
                     java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                    byte[] buf = new byte[8192]; int n;
                    while ((n = in.read(buf)) > 0) fos.write(buf, 0, n);
                    android.widget.Toast.makeText(act, "Логи сохранены: " + out.getAbsolutePath(), android.widget.Toast.LENGTH_LONG).show();
                }
            } catch (Throwable t) {
                android.widget.Toast.makeText(act, "Скачай через «Скопировать» и вставь в чат.", android.widget.Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) { web.goBack(); } else { super.onBackPressed(); }
    }

    static class Bridge {
        final MainActivity act;
        Bridge(MainActivity a) { act = a; }
        @android.webkit.JavascriptInterface
        public void logout() {
            android.webkit.CookieManager.getInstance().removeAllCookies(null);
            act.web.loadUrl("https://accounts.google.com/signin/v2/identifier?continue=" +
                "https%3A%2F%2Fphotos.google.com%2F&hl=ru");
        }
    }

    static class GsClient extends WebViewClient {
        final MainActivity act;
        GsClient(MainActivity a) { act = a; }

        // мгновенный тёмный фон на onPageStarted — до отрисовки Google; убирает вспышку их тулбара при переходах
        static final String DARK_BG = "(function(){try{if(!document.getElementById('gs-bg')){var d=document.createElement('div');d.id='gs-bg';d.style.cssText='position:fixed;inset:0;z-index:99990;background:#0d0f12;';var host=document.body||document.documentElement;if(host)host.appendChild(d);}}catch(e){}})();";

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            try { view.evaluateJavascript(DARK_BG, null); } catch (Throwable t) {}
            injectFull(view); // ранняя инъекция: карточка с превью из localStorage показывается сразу, без ожидания finish
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            injectFull(view); // идемпотентна: JS-страховка __gsLoaded блокирует повтор в том же документе
        }

        void injectFull(WebView view) {
            // BUGFIX: in.available() не гарантирует весь размер потока — читаем циклом
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            try (java.io.InputStream in = act.getResources().openRawResource(R.raw.swipe)) {
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            } catch (Throwable t) { return; }
            byte[] all = bos.toByteArray();
            if (all.length == 0) return;
            try { view.evaluateJavascript(new String(all, "UTF-8"), null); }
            catch (Throwable t) { }
        }
    }
}