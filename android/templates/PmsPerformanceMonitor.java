package com.aurelia.pms;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
/** Private, bounded, local-only performance ring buffer. No guest or payment data is stored. */
final class PmsPerformanceMonitor {
  private static final Object LOCK = new Object();
  private static final String PREFS = "aurelia_performance";
  private static final String EVENTS_KEY = "events_v1";
  private static final int MAX_EVENTS = 256;
  private static final long MAX_VALUE = 600000L;
  private static final Set<String> CATEGORIES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
      "ui_jank", "ui_render", "slow_query", "workspace_signature", "workspace_serialize",
      "workspace_commit", "workspace_save", "backup", "photo_import", "photo_view", "photo_backup", "memory_trim"
  )));
  private static final ArrayDeque<JSONObject> EVENTS = new ArrayDeque<>();
  private static SharedPreferences preferences;
  private static long lastJankSampleElapsedMs;
  private PmsPerformanceMonitor() {}
  static void initialize(Context context) {
    if (context == null) return;
    synchronized (LOCK) {
      if (preferences != null) return;
      preferences = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      try {
        JSONArray saved = new JSONArray(preferences.getString(EVENTS_KEY, "[]"));
        for (int i = Math.max(0, saved.length() - MAX_EVENTS); i < saved.length(); i++) {
          JSONObject item = saved.optJSONObject(i);
          if (item == null) continue;
          String category = item.optString("category", "");
          long value = item.optLong("value", -1L), at = item.optLong("at", -1L);
          if (CATEGORIES.contains(category) && value >= 0 && value <= MAX_VALUE && at > 0) addLocked(event(category, value, at));
        }
      } catch (Exception invalidLog) {
        preferences.edit().remove(EVENTS_KEY).apply();
        EVENTS.clear();
      }
    }
  }
  static void record(Context context, String category, long value) {
    if (context == null || !CATEGORIES.contains(category) || value < 0 || value > MAX_VALUE) return;
    initialize(context);
    long elapsed = SystemClock.elapsedRealtime();
    synchronized (LOCK) {
      if ("ui_jank".equals(category)) {
        if (elapsed - lastJankSampleElapsedMs < 1000L) return;
        lastJankSampleElapsedMs = elapsed;
      }
      addLocked(event(category, value, System.currentTimeMillis()));
    }
  }
  static void recordSlowQuery(Context context, long durationMs) {
    if (durationMs >= 50L) record(context, "slow_query", durationMs);
  }
  static void persist(Context context) {
    initialize(context);
    if (preferences == null) return;
    final String encoded;
    synchronized (LOCK) { encoded = snapshotLocked().toString(); }
    preferences.edit().putString(EVENTS_KEY, encoded).apply();
  }
  static String snapshot(Context context) {
    initialize(context);
    synchronized (LOCK) { return snapshotLocked().toString(); }
  }
  static void clear(Context context) {
    initialize(context);
    synchronized (LOCK) { EVENTS.clear(); }
    if (preferences != null) preferences.edit().remove(EVENTS_KEY).apply();
  }
  private static JSONObject event(String category, long value, long at) {
    JSONObject item = new JSONObject();
    try { item.put("category", category); item.put("value", value); item.put("at", at); }
    catch (Exception ignored) {}
    return item;
  }
  private static void addLocked(JSONObject item) {
    while (EVENTS.size() >= MAX_EVENTS) EVENTS.removeFirst();
    EVENTS.addLast(item);
  }
  private static JSONArray snapshotLocked() {
    JSONArray result = new JSONArray();
    for (JSONObject item : EVENTS) result.put(item);
    return result;
  }
}
