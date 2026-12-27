package com.familymap;

import android.Manifest;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;

/** Saved settings and permission checks shared by every part of the app. */
final class App {
  static final String TAG = "FamilyMap";
  static final String SERVER = "https://familysecurity.onrender.com";

  static SharedPreferences prefs(Context c) { return c.getSharedPreferences("family", Context.MODE_PRIVATE); }
  static String key(Context c) { return prefs(c).getString("key", null); }
  static String member(Context c) { return prefs(c).getString("member", null); }
  static boolean sharing(Context c) { return key(c) != null && prefs(c).getBoolean("sharing", true); }

  static boolean has(Context c, String permission) {
    return c.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
  }
  static boolean fine(Context c) { return has(c, Manifest.permission.ACCESS_FINE_LOCATION); }
  static boolean background(Context c) {
    return Build.VERSION.SDK_INT < 29 || has(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION);
  }
  static boolean batteryFree(Context c) {
    return c.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(c.getPackageName());
  }

  /** From the background, Android only allows this with the "all the time" permission. */
  static void startFromBackground(Context c) { if (background(c)) startTracking(c); }

  static void startTracking(Context c) {
    if (!sharing(c) || !fine(c)) return;
    JobScheduler jobs = c.getSystemService(JobScheduler.class);
    if (jobs.getPendingJob(1) == null) {
      jobs.schedule(new JobInfo.Builder(1, new ComponentName(c, WatchdogJob.class))
          .setPeriodic(15 * 60_000L).setPersisted(true).build());
    }
    try {
      c.startForegroundService(new Intent(c, TrackService.class));
    } catch (RuntimeException e) {
      // Android can refuse a start from the background; the next watchdog run or app open retries.
      Log.w(TAG, "Could not start tracking", e);
    }
  }

  static void stopTracking(Context c) {
    c.getSystemService(JobScheduler.class).cancel(1);
    c.stopService(new Intent(c, TrackService.class));
  }
}
