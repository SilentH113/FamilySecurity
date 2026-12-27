package com.familymap;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
  // The code inside a personal link (#k=p1.KEY) and inside the website's Connect button.
  private static final Pattern CODE = Pattern.compile("(p\\d+)\\.([\\w-]{8,})");

  private final Handler ui = new Handler(Looper.getMainLooper());
  private LinearLayout root;
  private TextView status;
  private Button action;
  private Button pause;
  private WebView web;
  private boolean askedFine;
  private final Runnable tick = new Runnable() {
    @Override public void run() { update(); ui.postDelayed(this, 5000); }
  };

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    connectFrom(getIntent().getDataString());
    build();
  }

  @Override protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    if (connectFrom(i.getDataString())) build();
  }

  @Override protected void onResume() {
    super.onResume();
    App.startTracking(this);
    if (web != null) web.onResume();
    ui.post(tick);
  }

  @Override protected void onPause() {
    ui.removeCallbacks(tick);
    if (web != null) web.onPause();
    super.onPause();
  }

  private boolean connectFrom(String text) {
    if (text == null) return false;
    Matcher m = CODE.matcher(text);
    if (!m.find()) return false;
    boolean changed = !m.group(2).equals(App.key(this));
    if (changed) {
      App.stopTracking(this);
      Queue q = new Queue(this); // never send one person's points under another name
      q.clear();
      q.close();
    }
    App.prefs(this).edit().putString("member", m.group(1)).putString("key", m.group(2))
        .putBoolean("sharing", true).putBoolean("rejected", false).apply();
    return true;
  }

  private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

  private void build() {
    if (web != null) { web.destroy(); web = null; }
    root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    status = new TextView(this);
    status.setTextSize(16);
    status.setPadding(dp(16), dp(12), dp(16), dp(8));
    root.addView(status);
    action = new Button(this);
    root.addView(action);
    if (App.key(this) == null) buildConnect(); else buildMap();
    setContentView(root);
    update();
  }

  private void buildConnect() {
    status.setText("Paste the personal link you were sent. This phone will then share its location with your family, including when the app is closed. You can pause it at any time.");
    EditText link = new EditText(this);
    link.setHint("Personal link");
    link.setSingleLine();
    link.setPadding(dp(16), dp(16), dp(16), dp(16));
    root.addView(link, 1);
    action.setText("Connect");
    action.setOnClickListener(v -> {
      if (connectFrom(link.getText().toString())) build();
      else link.setError("This is not a personal family link");
    });
  }

  private void buildMap() {
    web = new WebView(this);
    web.getSettings().setJavaScriptEnabled(true);
    web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " FamilyMapApp");
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        if (r.getUrl().toString().startsWith(App.SERVER + "/")) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (RuntimeException ignored) { }
        return true;
      }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (!r.isForMainFrame()) return;
        v.loadData("<p style='font:18px sans-serif;padding:24px'>No connection. The map opens when you are back online. Your location is still being saved.</p>", "text/html", "utf-8");
        ui.postDelayed(MainActivity.this::loadMap, 15000);
      }
    });
    loadMap();
    root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
    pause = new Button(this);
    pause.setOnClickListener(v -> {
      boolean on = !App.sharing(this);
      App.prefs(this).edit().putBoolean("sharing", on).apply();
      if (on) App.startTracking(this); else App.stopTracking(this);
      update();
    });
    root.addView(pause);
  }

  private void loadMap() {
    if (web != null && !isDestroyed()) web.loadUrl(App.SERVER + "/#k=" + App.member(this) + "." + App.key(this));
  }

  private void show(String text, String button, View.OnClickListener click) {
    status.setText(text);
    action.setVisibility(button == null ? View.GONE : View.VISIBLE);
    if (button != null) { action.setText(button); action.setOnClickListener(click); }
  }

  /** Shows the one thing that most needs fixing, or that all is well. */
  private void update() {
    if (App.key(this) == null) return;
    pause.setText(App.sharing(this) ? "Pause sharing" : "Resume sharing");
    LocationManager lm = getSystemService(LocationManager.class);
    if (App.prefs(this).getBoolean("rejected", false)) {
      show("Your personal link no longer works. Ask for a new one and open it.", null, null);
    } else if (!App.sharing(this)) {
      show("Sharing is paused. Your family sees your last position only.", null, null);
    } else if (!App.fine(this)) {
      show("Step 1 of 3: allow precise location, so your family can see where you are.", "Allow location", v -> askFine());
    } else if (!App.background(this)) {
      show("Step 2 of 3: choose “Allow all the time”, so it also works when the app is closed.", "Allow all the time", v ->
          requestPermissions(new String[] {Manifest.permission.ACCESS_BACKGROUND_LOCATION}, 2));
    } else if (!App.batteryFree(this)) {
      show("Step 3 of 3: let the app run in the background, or the phone may stop it.", "Allow background use", v -> askBattery());
    } else if (!lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
      show("Location is turned off on this phone.", "Turn on location", v ->
          startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)));
    } else {
      long sent = App.prefs(this).getLong("sent", 0);
      long minutes = (System.currentTimeMillis() - sent) / 60000;
      show(sent == 0 ? "Finding your location…" : "Sharing is on. Last sent " + (minutes < 1 ? "just now." : minutes + " min ago."), null, null);
    }
  }

  private void askFine() {
    if (askedFine && !shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)) {
      openAppSettings("In Permissions, set Location to “Allow all the time” with precise location on.");
      return;
    }
    askedFine = true;
    String[] base = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
    if (Build.VERSION.SDK_INT >= 33) base = new String[] {base[0], base[1], Manifest.permission.POST_NOTIFICATIONS};
    requestPermissions(base, 1);
  }

  private void askBattery() {
    try {
      startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
    } catch (RuntimeException e) {
      openAppSettings("In Battery, choose “Unrestricted”.");
    }
  }

  private void openAppSettings(String help) {
    new AlertDialog.Builder(this).setMessage(help).setPositiveButton("Open settings", (d, w) ->
        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())))).show();
  }

  @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
    App.startTracking(this);
    if (code == 2 && !App.background(this)) openAppSettings("In Permissions, Location, choose “Allow all the time”.");
    update();
  }

  @Override protected void onDestroy() {
    ui.removeCallbacksAndMessages(null);
    if (web != null) web.destroy();
    web = null;
    super.onDestroy();
  }
}
