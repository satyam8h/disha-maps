package app.disha.maps;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.provider.MediaStore;
import android.speech.RecognizerIntent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Disha for Android: the Disha web app in a full-screen WebView, plus the few things a web page
 * cannot do on its own: the location permission prompt, the share sheet, saving files, spoken
 * directions through the phone's own voice, navigation that carries on with the screen off, and
 * places shared to Disha from other apps. The app itself is the website, so updates to the site
 * reach the app without a new APK.
 */
public class MainActivity extends Activity {
    private static final String HOME = "https://satyam8h.github.io/disha-maps/";
    private static final String HOST = "satyam8h.github.io";
    private static final String PATH = "/disha-maps";
    private static final int REQ_LOCATION = 41;
    private static final int REQ_FILE = 42;
    private static final int REQ_NOTIF = 43;
    private static final int REQ_VOICE = 44;

    private static final String OFFLINE_HTML =
            "<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<style>body{font-family:sans-serif;margin:0;min-height:100vh;display:flex;flex-direction:column;"
            + "align-items:center;justify-content:center;text-align:center;padding:24px;background:#17181c;color:#e8eaed}"
            + "h1{font-size:22px;margin:0 0 8px}p{opacity:.75;margin:0 0 24px}"
            + "a{background:#4a90ff;color:#fff;text-decoration:none;padding:12px 28px;border-radius:24px;font-weight:600}"
            + "</style></head><body><h1>Can&#39;t reach Disha</h1>"
            + "<p>Check your internet connection and try again.</p>"
            + "<a href='" + HOME + "'>Try again</a></body></html>";

    private WebView web;
    private View fullView;                                  // a video shown full screen, while it is
    private WebChromeClient.CustomViewCallback fullCallback;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;
    private ValueCallback<Uri[]> fileCallback;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Speech speech;
    private boolean visible = true;
    private boolean navigating;
    private LocationManager locations;
    private LocationListener gps;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        final boolean night = isNight();
        applyBars(night ? "#17181c" : "#ffffff", night);

        web = new WebView(this);
        web.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setBackgroundColor(night ? 0xFF17181C : 0xFFFFFFFF);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setSupportMultipleWindows(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " DishaAndroid/1");

        web.addJavascriptInterface(new Bridge(), "DishaAndroid");
        web.setWebViewClient(new AppClient());
        web.setWebChromeClient(new AppChrome());

        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            openIntent(getIntent(), true);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (web != null) {
            openIntent(intent, false);
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        visible = true;
    }

    @Override
    protected void onStop() {
        // With the screen off the page is hidden and the browser pauses its own location updates,
        // so from here the app forwards the GPS readings to the page itself (see startGps).
        visible = false;
        super.onStop();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (web != null) {
            web.saveState(outState);
        }
    }

    @Override
    public void onBackPressed() {
        if (fullView != null) {
            // Back first leaves full screen
            WebChromeClient.CustomViewCallback cb = fullCallback;
            hideFullView();
            if (cb != null) cb.onCustomViewHidden();
            return;
        }
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        setNavigating(false);
        io.shutdownNow();
        if (speech != null) {
            speech.shutdown();
            speech = null;
        }
        if (web != null) {
            ViewGroup parent = (ViewGroup) web.getParent();
            if (parent != null) {
                parent.removeView(web);
            }
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION && pendingGeoCallback != null) {
            boolean granted = false;
            for (int r : grantResults) {
                if (r == PackageManager.PERMISSION_GRANTED) {
                    granted = true;
                }
            }
            pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
            pendingGeoCallback = null;
            pendingGeoOrigin = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE && fileCallback != null) {
            Uri[] picked = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            fileCallback.onReceiveValue(picked);
            fileCallback = null;
        } else if (requestCode == REQ_VOICE) {
            onVoiceResult(resultCode, data);
        }
    }

    /** The phone's speech recogniser has finished: give the page what was said, or why not. */
    private void onVoiceResult(int resultCode, Intent data) {
        if (resultCode == RESULT_OK && data != null) {
            ArrayList<String> heard = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (heard != null && !heard.isEmpty() && heard.get(0) != null && heard.get(0).trim().length() > 0) {
                callPage("window.dishaVoiceResult&&window.dishaVoiceResult(" + JSONObject.quote(heard.get(0)) + ")");
                return;
            }
            voiceFailed("no-match");
        } else if (resultCode == RESULT_CANCELED) {
            voiceFailed("cancelled");
        } else if (resultCode == RecognizerIntent.RESULT_NO_MATCH) {
            voiceFailed("no-match");
        } else if (resultCode == RecognizerIntent.RESULT_NETWORK_ERROR) {
            voiceFailed("network");
        } else {
            voiceFailed("error");
        }
    }

    private void voiceFailed(String code) {
        callPage("window.dishaVoiceError&&window.dishaVoiceError(" + JSONObject.quote(code) + ")");
    }

    /** Open the phone's speech recogniser for a search; the page hears the answer through dishaVoiceResult. */
    private void listenForSearch(String lang, String prompt) {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH);
        if (lang != null && lang.length() > 0 && lang.length() < 16) {
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        }
        String text = prompt == null ? "" : prompt.trim();
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, text.length() > 0 && text.length() < 60 ? text : getString(R.string.voice_prompt));
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            startActivityForResult(i, REQ_VOICE);
        } catch (RuntimeException e) {
            // no recogniser installed (ActivityNotFoundException), or it refused to start
            voiceFailed("unavailable");
        }
    }

    private boolean canListen() {
        try {
            return !getPackageManager().queryIntentActivities(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH), 0).isEmpty();
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** Run a line of script on the page, if there is one. */
    private void callPage(String js) {
        if (web != null) {
            web.evaluateJavascript("(function(){try{" + js + "}catch(e){}})()", null);
        }
    }

    // ---- helpers ----

    private boolean isNight() {
        int mode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mode == Configuration.UI_MODE_NIGHT_YES;
    }

    private static boolean isOurs(Uri u) {
        String path = u.getPath();
        return "https".equals(u.getScheme()) && HOST.equals(u.getHost())
                && path != null && path.startsWith(PATH);
    }

    /**
     * What an incoming intent asks for: null for an ordinary launch (icon, notification), otherwise
     * a Result (possibly "nothing found") for a shared place, a geo: link or a map link.
     */
    private static LinkParser.Result incoming(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
            return null; // reopened from recents: do not replay the old share
        }
        String action = intent.getAction();
        if (Intent.ACTION_SEND.equals(action)) {
            return LinkParser.fromText(intent.getStringExtra(Intent.EXTRA_TEXT));
        }
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            Uri d = intent.getData();
            if ("geo".equals(d.getScheme())) {
                return LinkParser.fromGeoUri(d.toString());
            }
            if (isOurs(d)) {
                return new LinkParser.Result(d.toString(), null, null);
            }
            if ("https".equals(d.getScheme())) {
                return LinkParser.fromText(d.toString());
            }
        }
        return null;
    }

    /** Open whatever the intent asks for. cold: the page has not been loaded yet. */
    private void openIntent(Intent intent, final boolean cold) {
        LinkParser.Result r = incoming(intent);
        if (r == null) {
            if (cold) {
                web.loadUrl(HOME);
            }
            return;
        }
        if (r.url != null) {
            deliver(r.url, cold);
            return;
        }
        if (r.resolve != null) {
            // a short link: learn the place first (a moment, off the main thread)
            toast("Opening location\u2026");
            final String shortUrl = r.resolve;
            final String hint = r.hint;
            try {
                io.execute(new Runnable() {
                    @Override
                    public void run() {
                        final String dest = LinkResolver.follow(shortUrl, hint);
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (web == null) {
                                    return;
                                }
                                if (dest != null) {
                                    deliver(dest, cold);
                                } else {
                                    toast("Couldn\u2019t read that location link");
                                    if (cold) {
                                        web.loadUrl(HOME);
                                    }
                                }
                            }
                        });
                    }
                });
            } catch (RuntimeException e) {
                if (cold) {
                    web.loadUrl(HOME);
                }
            }
            return;
        }
        toast("No place found in that");
        if (cold) {
            web.loadUrl(HOME);
        }
    }

    /**
     * Show a Disha address. On a running page this goes through the page's own hook so navigation
     * and the current screen are not thrown away by a reload; if the hook is missing it reloads.
     */
    private void deliver(final String url, boolean cold) {
        if (web == null) {
            return;
        }
        String query = Uri.parse(url).getEncodedQuery();
        if (cold || query == null) {
            web.loadUrl(url);
            return;
        }
        String js = "(function(){try{return !!(window.dishaOpenLink&&window.dishaOpenLink("
                + JSONObject.quote("?" + query) + "));}catch(e){return false;}})()";
        web.evaluateJavascript(js, new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (!"true".equals(value) && web != null) {
                    web.loadUrl(url);
                }
            }
        });
    }

    private void openExternal(Uri u) {
        String scheme = u.getScheme();
        boolean allowed = "http".equals(scheme) || "https".equals(scheme) || "tel".equals(scheme)
                || "mailto".equals(scheme) || "geo".equals(scheme);
        if (!allowed) {
            return;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException e) {
            toast("No app can open this link");
        }
    }

    private void toast(final String message) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show();
            }
        });
    }

    private void doShare(String title, String text) {
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_SUBJECT, title);
            send.putExtra(Intent.EXTRA_TEXT, text);
            startActivity(Intent.createChooser(send, null));
        } catch (ActivityNotFoundException e) {
            toast("Nothing to share with");
        }
    }

    // ---- full screen video (Disha Live cameras, and YouTube's own full screen button) ----

    private static final int IMMERSIVE = View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;

    private void showFullView(View view, WebChromeClient.CustomViewCallback callback) {
        if (fullView != null) {
            callback.onCustomViewHidden();
            return;
        }
        fullView = view;
        fullCallback = callback;
        view.setBackgroundColor(Color.BLACK);
        ((ViewGroup) getWindow().getDecorView()).addView(view, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(decor.getSystemUiVisibility() | IMMERSIVE);
    }

    private void hideFullView() {
        if (fullView == null) return;
        ((ViewGroup) getWindow().getDecorView()).removeView(fullView);
        fullView = null;
        fullCallback = null;
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(decor.getSystemUiVisibility() & ~IMMERSIVE);
    }

    private void applyBars(String color, boolean dark) {
        try {
            int c = Color.parseColor(color);
            Window w = getWindow();
            w.setStatusBarColor(c);
            w.setNavigationBarColor(c);
            View decor = w.getDecorView();
            int flags = decor.getSystemUiVisibility();
            int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            flags = dark ? (flags & ~light) : (flags | light);
            decor.setSystemUiVisibility(flags);
        } catch (RuntimeException ignored) {
            // an odd colour string from the page: keep the current bars
        }
    }

    // ---- navigation with the screen off ----

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private synchronized Speech speech() {
        if (speech == null) {
            speech = new Speech(getApplicationContext());
        }
        return speech;
    }

    /** The page says guidance started or ended. */
    private void setNavigating(boolean on) {
        if (on == navigating) {
            return;
        }
        navigating = on;
        if (on) {
            if (web != null) {
                // keep the page's renderer at full priority even when the window is hidden
                web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            }
            askForNotificationsOnce();
            if (hasLocationPermission()) {
                try {
                    NavService.start(this);
                } catch (RuntimeException e) {
                    // not allowed right now: guidance still works while Disha is on screen
                }
                startGps();
            }
            speech().warmUp();
        } else {
            stopGps();
            try {
                NavService.stop(this);
            } catch (RuntimeException ignored) {
                // nothing was running
            }
            if (web != null) {
                web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, true);
            }
        }
    }

    private void askForNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33
                || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            return;
        }
        SharedPreferences prefs = getSharedPreferences("disha", MODE_PRIVATE);
        if (prefs.getBoolean("askedNotifications", false)) {
            return;
        }
        prefs.edit().putBoolean("askedNotifications", true).apply();
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
    }

    /**
     * While navigating, read the GPS here and push each reading to the page whenever the screen is
     * off or another app is in front. The browser pauses its own geolocation for a hidden page, so
     * without this guidance would stop at the lock screen. While Disha is on screen the page's own
     * location updates are used and these readings are dropped.
     */
    private void startGps() {
        if (gps != null) {
            return;
        }
        try {
            locations = (LocationManager) getSystemService(LOCATION_SERVICE);
            if (locations == null || !locations.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                return;
            }
            gps = new LocationListener() {
                @Override
                public void onLocationChanged(Location l) {
                    pushFix(l);
                }

                @Override
                public void onStatusChanged(String provider, int status, Bundle extras) { }

                @Override
                public void onProviderEnabled(String provider) { }

                @Override
                public void onProviderDisabled(String provider) { }
            };
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, gps, Looper.getMainLooper());
        } catch (RuntimeException e) { // includes SecurityException when location is not allowed
            gps = null;
        }
    }

    private void stopGps() {
        if (locations != null && gps != null) {
            try {
                locations.removeUpdates(gps);
            } catch (RuntimeException ignored) {
                // already removed
            }
        }
        gps = null;
    }

    private void pushFix(Location l) {
        if (visible || web == null || l == null) {
            return;
        }
        String accuracy = l.hasAccuracy() ? String.format(Locale.ROOT, "%.1f", l.getAccuracy()) : "null";
        String speed = l.hasSpeed() ? String.format(Locale.ROOT, "%.2f", l.getSpeed()) : "null";
        String bearing = l.hasBearing() ? String.format(Locale.ROOT, "%.1f", l.getBearing()) : "null";
        web.evaluateJavascript(String.format(Locale.ROOT,
                "window.dishaFix&&window.dishaFix(%.7f,%.7f,%s,%s,%s,%d)",
                l.getLatitude(), l.getLongitude(), accuracy, speed, bearing, l.getTime()), null);
    }

    // ---- WebView clients ----

    private class AppClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (isOurs(u) || "about".equals(u.getScheme()) || "data".equals(u.getScheme())) {
                return false;
            }
            openExternal(u);
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            // ERROR_UNKNOWN also covers navigations the page cancelled itself; those are not outages.
            if (request.isForMainFrame() && error.getErrorCode() != WebViewClient.ERROR_UNKNOWN) {
                view.loadDataWithBaseURL(null, OFFLINE_HTML, "text/html", "UTF-8", null);
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }

    private class AppChrome extends WebChromeClient {
        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            showFullView(view, callback);
        }

        @Override
        public void onHideCustomView() {
            hideFullView();
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                callback.invoke(origin, true, false);
                return;
            }
            pendingGeoOrigin = origin;
            pendingGeoCallback = callback;
            requestPermissions(new String[]{
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOCATION);
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(null);
            }
            fileCallback = callback;
            try {
                startActivityForResult(params.createIntent(), REQ_FILE);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
            return true;
        }
    }

    // ---- what the web app can ask of the phone (window.DishaAndroid) ----

    private class Bridge {
        @JavascriptInterface
        public void keepAwake(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (on) {
                        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    } else {
                        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    }
                }
            });
        }

        @JavascriptInterface
        public void setBars(final String color, final boolean dark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyBars(color, dark);
                }
            });
        }

        @JavascriptInterface
        public void share(final String title, final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    doShare(title, text);
                }
            });
        }

        /** Which generation of the bridge this app has (the page checks each function it uses anyway). */
        @JavascriptInterface
        public int version() {
            return 3;
        }

        /** Whether the app already has location permission (a WebView cannot always tell the page). */
        @JavascriptInterface
        public boolean hasLocationPermission() {
            return MainActivity.this.hasLocationPermission();
        }

        /** Whether this phone has a speech recogniser the search box can use. */
        @JavascriptInterface
        public boolean hasVoiceSearch() {
            return canListen();
        }

        /** Listen for a search. The answer comes back as window.dishaVoiceResult(text) or window.dishaVoiceError(code). */
        @JavascriptInterface
        public void startVoiceSearch(final String lang, final String prompt) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    listenForSearch(lang, prompt);
                }
            });
        }

        /** Speak with the phone's own voice. False means "no voice for that language: use the browser". */
        @JavascriptInterface
        public boolean speak(String text, String lang, boolean interrupt) {
            return speech().speak(text, lang, interrupt);
        }

        @JavascriptInterface
        public void stopSpeaking() {
            Speech sp;
            synchronized (MainActivity.this) {
                sp = speech;
            }
            if (sp != null) {
                sp.stop();
            }
        }

        /** Guidance started (true) or ended (false). */
        @JavascriptInterface
        public void navActive(final boolean on) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    setNavigating(on);
                }
            });
        }

        @JavascriptInterface
        public boolean saveFile(final String name, String mime, String text) {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        return false;
                    }
                    OutputStream out = getContentResolver().openOutputStream(uri);
                    if (out == null) {
                        return false;
                    }
                    try {
                        out.write(text.getBytes(StandardCharsets.UTF_8));
                    } finally {
                        out.close();
                    }
                    toast("Saved to Downloads");
                    return true;
                }
                // Older phones: hand the text to the share sheet so it can be kept somewhere.
                final String body = text;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        doShare(name, body);
                    }
                });
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }
}
