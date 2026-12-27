package com.familymap;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.LocationRequest;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Base64;
import android.util.Log;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Records this phone's location and sends it to the family server, also with the screen off. */
public class TrackService extends Service implements LocationListener {
  private static final long INTERVAL_MS = 30_000;
  private static final long STILL_MS = 3 * 60_000; // when not moving, report this often
  private static final float MOVED_METERS = 25;
  private static final int POOR_ACCURACY = 300;

  private LocationManager locations;
  private ConnectivityManager network;
  private PowerManager.WakeLock wake;
  private HandlerThread thread;
  private Handler worker;
  private Queue queue;
  private Location last;
  private boolean listening;
  private final Runnable flush = this::flush;

  private final ConnectivityManager.NetworkCallback online = new ConnectivityManager.NetworkCallback() {
    @Override public void onAvailable(Network n) { sendSoon(); }
  };

  @Override public IBinder onBind(Intent i) { return null; }

  @Override public void onCreate() {
    super.onCreate();
    locations = getSystemService(LocationManager.class);
    network = getSystemService(ConnectivityManager.class);
    wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "familymap:send");
    wake.setReferenceCounted(false);
    queue = new Queue(this);
    thread = new HandlerThread("tracker");
    thread.start();
    worker = new Handler(thread.getLooper());
    network.registerDefaultNetworkCallback(online);
  }

  @Override public int onStartCommand(Intent intent, int flags, int id) {
    try {
      if (Build.VERSION.SDK_INT >= 29) startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
      else startForeground(1, notification());
    } catch (RuntimeException e) { // permission removed, or start not allowed right now
      Log.w(App.TAG, "Tracking not allowed", e);
      stopSelf();
      return START_NOT_STICKY;
    }
    if (!App.sharing(this) || !App.fine(this)) {
      stopSelf();
      return START_NOT_STICKY;
    }
    listen();
    sendSoon();
    return START_STICKY;
  }

  private Notification notification() {
    NotificationManager nm = getSystemService(NotificationManager.class);
    nm.createNotificationChannel(new NotificationChannel("track", "Location sharing", NotificationManager.IMPORTANCE_LOW));
    PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
    return new Notification.Builder(this, "track").setSmallIcon(R.drawable.pin)
        .setContentTitle("Sharing your location with your family")
        .setContentText("Tap to see the map or pause").setContentIntent(open).setOngoing(true).build();
  }

  private void listen() {
    if (listening) return;
    try {
      if (Build.VERSION.SDK_INT >= 31 && locations.hasProvider(LocationManager.FUSED_PROVIDER)) {
        LocationRequest r = new LocationRequest.Builder(INTERVAL_MS).setQuality(LocationRequest.QUALITY_HIGH_ACCURACY).build();
        locations.requestLocationUpdates(LocationManager.FUSED_PROVIDER, r, worker::post, this);
      } else {
        for (String p : new String[] {LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
          if (locations.getAllProviders().contains(p)) locations.requestLocationUpdates(p, INTERVAL_MS, 0, this, thread.getLooper());
        }
      }
      listening = true;
    } catch (SecurityException e) {
      Log.w(App.TAG, "Location permission missing", e);
      stopSelf();
    }
  }

  @Override public void onLocationChanged(Location l) {
    if (last != null) {
      long gap = l.getTime() - last.getTime();
      boolean overdue = gap >= STILL_MS;
      if (gap < 0) return;
      if (!overdue && l.distanceTo(last) < MOVED_METERS) return;
      if (!overdue && l.getAccuracy() > POOR_ACCURACY && last.getAccuracy() <= POOR_ACCURACY) return;
    }
    last = l;
    try {
      JSONObject o = new JSONObject().put("_type", "location").put("lat", l.getLatitude()).put("lon", l.getLongitude())
          .put("tst", l.getTime() / 1000).put("acc", Math.round(l.getAccuracy()));
      if (l.hasSpeed()) o.put("vel", Math.round(l.getSpeed() * 3.6));
      int battery = getSystemService(BatteryManager.class).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
      if (battery >= 0 && battery <= 100) o.put("batt", battery);
      queue.add(o.toString());
    } catch (org.json.JSONException e) {
      Log.w(App.TAG, "Bad point", e);
    }
    sendSoon();
  }
  // Needed on Android 10 and older, where these have no default body.
  @Override public void onProviderEnabled(String p) {}
  @Override public void onProviderDisabled(String p) {}
  @Override public void onStatusChanged(String p, int s, Bundle b) {}

  private void sendSoon() {
    worker.removeCallbacks(flush);
    worker.post(flush);
  }

  private void flush() {
    wake.acquire(60_000);
    try {
      for (Queue.Batch b; (b = queue.next()) != null; ) {
        int status = post(b.json);
        if (status == 401) {
          App.prefs(this).edit().putBoolean("rejected", true).apply();
          return;
        }
        if (status != 200) throw new java.io.IOException("Server answered " + status);
        queue.remove(b);
        App.prefs(this).edit().putBoolean("rejected", false).putLong("sent", System.currentTimeMillis()).apply();
        wake.acquire(60_000);
      }
    } catch (java.io.IOException e) {
      Log.i(App.TAG, "Will retry: " + e.getMessage());
      worker.removeCallbacks(flush);
      worker.postDelayed(flush, 60_000);
    } finally {
      wake.release();
    }
  }

  private int post(String json) throws java.io.IOException {
    HttpURLConnection c = (HttpURLConnection) new URL(App.SERVER + "/pub").openConnection();
    try {
      c.setConnectTimeout(20_000);
      c.setReadTimeout(20_000);
      c.setDoOutput(true);
      c.setRequestProperty("Content-Type", "application/json");
      String login = App.member(this) + ":" + App.key(this);
      c.setRequestProperty("Authorization", "Basic " + Base64.encodeToString(login.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
      try (OutputStream out = c.getOutputStream()) { out.write(json.getBytes(StandardCharsets.UTF_8)); }
      int status = c.getResponseCode();
      if (status == 200) try (InputStream in = c.getInputStream()) { while (in.read() >= 0) { } }
      return status;
    } finally {
      c.disconnect();
    }
  }

  @Override public void onDestroy() {
    locations.removeUpdates(this);
    network.unregisterNetworkCallback(online);
    worker.removeCallbacksAndMessages(null);
    worker.post(queue::close);
    thread.quitSafely();
    super.onDestroy();
  }
}
