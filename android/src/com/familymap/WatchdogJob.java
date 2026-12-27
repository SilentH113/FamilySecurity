package com.familymap;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Every 15 minutes, brings tracking back if the phone stopped it. */
public class WatchdogJob extends JobService {
  @Override public boolean onStartJob(JobParameters p) { App.startFromBackground(this); return false; }
  @Override public boolean onStopJob(JobParameters p) { return false; }
}
