package com.aurelia.pms;

import android.app.Notification;
import android.content.ComponentName;
import android.os.Bundle;
import android.os.Build;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Optional, user-enabled incoming UPI notification observer.
 * Captures only allowlisted UPI/bank apps and only credit-like UPI alerts.
 * The encrypted SQLCipher repository must be unlocked; no SMS permission is used.
 */
public final class AureliaUPINotificationListener extends NotificationListenerService {
  private static final String TAG = "AureliaUPIObserver";
  // Narrow financial-app allowlist. Gmail/Google Messages/Samsung Messages are
  // notification-preview sources only; no inbox or SMS permission is requested.
  private static final Set<String> ALLOWED_PACKAGES = new HashSet<>(Arrays.asList(
    "com.axis.mobile",
    "com.bankofbaroda.mconnect",
    "com.bankofbaroda.upi",
    "com.canarabank.mobility",
    "com.csam.icici.bank.imobile",
    "com.dreamplug.androidapp",
    "com.epifi.paisa",
    "com.fampay.in",
    "com.fedmobile",
    "com.fisglobal.bandhanupi.app",
    "com.freecharge.android",
    "com.google.android.apps.nbu.paisa.user",
    "com.hdfcbank.payzapp",
    "com.icicibank.pockets",
    "com.idfcfirstbank.optimus",
    "com.infrasoft.uboi",
    "com.infrasofttech.indianbank",
    "com.mgs.induspsp",
    "com.mobikwik_new",
    "com.msf.kbank.mobile",
    "com.myairtelapp",
    "com.phonepe.app",
    "com.samsung.android.spay",
    "com.sbi.lotusintouch",
    "com.sbi.upi",
    "com.snapwork.hdfc",
    "com.tatadigital.tcp",
    "com.upi.axispay",
    "in.gokiwi.kiwitpap",
    "in.org.npci.upiapp",
    "indwin.c3.shareapp",
    "money.jupiter",
    "net.one97.paytm",
    "com.google.android.apps.messaging",
    "com.samsung.android.messaging",
    "com.android.mms",
    "com.miui.mms"
  ));
  private static final Set<String> SMS_NOTIFICATION_PACKAGES = new HashSet<>(Arrays.asList(
    "com.google.android.apps.messaging",
    "com.samsung.android.messaging",
    "com.android.mms",
    "com.miui.mms"
  ));
  private static final String[] BANK_SMS_SENDER_IDS = {
    "HDFCBK", "HDFCBANK", "SBIINB", "SBIBNK", "SBIN", "ICICIB", "ICIBNK", "AXISBK", "AXISBANK",
    "KOTAKB", "KOTAK", "IDFCFB", "YESBNK", "FEDBNK", "UNIONB", "CANBNK", "PNBSMS",
    "BOIIND", "BOBSMS", "BOBIND", "INDUSB", "BANDHN", "CNRBNK", "IDBIBK", "RBLBNK", "AUBLBNK",
    "MAHABNK", "UCOBANK", "INDIANB", "PUNB", "JKBANK", "DCBBANK", "CSBANK",
    "SIBANK", "KVBANK", "TMBLTD", "KARUR", "DBSBANK", "IDBIBANK"
  };
  private static final Pattern AMOUNT = Pattern.compile("(?:₹|INR\\s*|Rs\\.?\\s*)([0-9,]+(?:\\.[0-9]{1,2})?)|([0-9,]+(?:\\.[0-9]{1,2})?)\\s*(?:INR|Rs\\.?)", Pattern.CASE_INSENSITIVE);
  private static final Pattern BALANCE = Pattern.compile("(?i)(?:(?:available|avl|current|ledger|closing|total)\\s+)?(?:bal|balance)\\s*[:=-]?\\s*(?:₹|INR\\s*|Rs\\.?\\s*)?[0-9,]+(?:\\.[0-9]{1,2})?");
  private static final Pattern UTR = Pattern.compile("\\b(?:UTR|UPI\\s*(?:Ref(?:erence)?|ID|Txn)|RRN|Ref(?:erence)?\\s*(?:No\\.?|Number)?)\\s*[:#-]?\\s*([A-Z0-9_-]{8,30})\\b", Pattern.CASE_INSENSITIVE);
  private static final Pattern SENDER = Pattern.compile("(?i)(?:from|by)\\s+([\\p{L}][\\p{L}\\p{M} .-]{1,60}?)(?=\\s*(?:\\(|<)|\\s+(?:via|on|at|upi|vpa|utr|rrn|ref|txn|transaction|a/c|account)\\b|[,;|.]|$)");
  private static final Pattern VPA = Pattern.compile("([A-Za-z0-9._-]{2,64}@[A-Za-z0-9-]{2,64}(?:[.][A-Za-z0-9-]{2,64})*)");
  private static final String[] CREDIT = {"credited", "received", "received from", "paid you", "money received", "payment received", "deposit", "transferred to your", "added to account"};
  private static final String[] EXCLUDE = {"debited", "withdrawn", "deducted", "spent", "paid to", "you paid", "sent to", "money sent", "payment failed", "declined", "reversed", "refund", "otp"};
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private volatile boolean connected;

  @Override public void onListenerConnected() {
    super.onListenerConnected();
    connected = true;
    getSharedPreferences("aurelia_upi_observer", MODE_PRIVATE).edit()
      .putBoolean("connected", true).putLong("last_connected_at", System.currentTimeMillis()).apply();
  }

  @Override public void onListenerDisconnected() {
    connected = false;
    getSharedPreferences("aurelia_upi_observer", MODE_PRIVATE).edit().putBoolean("connected", false).apply();
    super.onListenerDisconnected();
    if (Build.VERSION.SDK_INT >= 24) {
      requestRebind(new ComponentName(this, AureliaUPINotificationListener.class));
    }
  }

  @Override public void onNotificationPosted(StatusBarNotification posted) {
    if (!connected || posted == null || posted.getNotification() == null) return;
    String packageName = posted.getPackageName();
    if (packageName == null || !ALLOWED_PACKAGES.contains(packageName)) return;
    Bundle extras = posted.getNotification().extras;
    String title = notificationTitle(extras);
    String text = notificationText(extras);
    if (text.isEmpty() || text.length() > 4000) return;
    // Messages apps are observed only for notifications whose sender is a known bank.
    // Other personal SMS previews are discarded before parsing or persistence.
    if (SMS_NOTIFICATION_PACKAGES.contains(packageName) && !isBankSmsSender(title)) return;
    ParsedCredit parsed = parseCredit(text);
    if (parsed == null) return;
    long receivedAt = posted.getPostTime() > 0L ? posted.getPostTime() : System.currentTimeMillis();
    String fingerprint;
    try {
      fingerprint = sha256(packageName + "|" + receivedAt + "|" + text.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT));
    } catch (Exception error) {
      Log.w(TAG, "UPI evidence fingerprint unavailable");
      return;
    }
    String evidenceId = "upi_noti_" + fingerprint.substring(0, 32);
    worker.execute(() -> {
      try (LocalPmsRepository repository = new LocalPmsRepository(this)) {
        repository.enqueueUpiEvidence(evidenceId, packageName, parsed.amountPaise,
          parsed.utr, parsed.senderVpa, parsed.senderName, text, receivedAt, fingerprint);
      } catch (Exception error) {
        // The database is intentionally not unlocked by the observer. If PMS is locked,
        // evidence is not persisted and no plaintext fallback is created.
        Log.w(TAG, "UPI observer could not persist evidence; PMS may be locked");
      }
    });
  }

  private static String notificationTitle(Bundle extras) {
    if (extras == null) return "";
    CharSequence title = extras.getCharSequence(Notification.EXTRA_TITLE);
    return title == null ? "" : title.toString().trim();
  }

  private static boolean isBankSmsSender(String title) {
    String normalizedTitle = title == null ? "" : title.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "");
    for (String senderId : BANK_SMS_SENDER_IDS) {
      if (normalizedTitle.contains(senderId)) return true;
    }
    return false;
  }

  private static String notificationText(Bundle extras) {
    if (extras == null) return "";
    StringBuilder value = new StringBuilder();
    append(value, extras.getCharSequence(Notification.EXTRA_TITLE));
    append(value, extras.getCharSequence(Notification.EXTRA_TEXT));
    append(value, extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
    append(value, extras.getCharSequence(Notification.EXTRA_SUB_TEXT));
    return value.toString().trim();
  }

  private static void append(StringBuilder target, CharSequence value) {
    if (value == null || value.length() == 0) return;
    if (target.length() > 0) target.append(" · ");
    target.append(value);
  }

  private static ParsedCredit parseCredit(String text) {
    String normalized = text.toLowerCase(Locale.ROOT);
    for (String word : EXCLUDE) if (normalized.contains(word)) return null;
    boolean credit = false;
    for (String word : CREDIT) if (normalized.contains(word)) { credit = true; break; }
    if (!credit || (!Pattern.compile("\\bupi\\b|vpa|utr|rrn", Pattern.CASE_INSENSITIVE).matcher(text).find() && !VPA.matcher(text).find())) return null;
    String amountCandidates = BALANCE.matcher(text).replaceAll(" ");
    Matcher amountMatcher = AMOUNT.matcher(amountCandidates);
    if (!amountMatcher.find()) return null;
    try {
      String parsedAmount = amountMatcher.group(1) != null ? amountMatcher.group(1) : amountMatcher.group(2);
      BigDecimal rupees = new BigDecimal(parsedAmount.replace(",", ""));
      long paise = rupees.movePointRight(2).longValueExact();
      if (paise <= 0L || paise > 100000000000L) return null;
      Matcher utrMatcher = UTR.matcher(text);
      String utr = utrMatcher.find() ? utrMatcher.group(1).toUpperCase(Locale.ROOT) : null;
      Matcher vpaMatcher = VPA.matcher(text);
      String senderVpa = null;
      if (vpaMatcher.find()) {
        String candidateVpa = vpaMatcher.group(1);
        if (!vpaMatcher.find()) senderVpa = candidateVpa;
      }
      Matcher senderMatcher = SENDER.matcher(text);
      String senderName = null;
      while (senderMatcher.find()) {
        String candidateName = senderMatcher.group(1).trim().replaceAll("\\s+", " ");
        if (candidateName.length() > 80 || candidateName.matches("(?i)your|your bank|your account|bank|account|customer|merchant|upi|upi id|upi payment|upi transaction|payment|payment received")) continue;
        senderName = candidateName;
        break;
      }
      return new ParsedCredit(paise, utr, senderVpa, senderName);
    } catch (Exception ignored) {
      return null;
    }
  }

  private static String sha256(String value) throws Exception {
    byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
    StringBuilder result = new StringBuilder(digest.length * 2);
    for (byte b : digest) result.append(String.format(Locale.ROOT, "%02x", b & 0xff));
    return result.toString();
  }

  @Override public void onDestroy() {
    connected = false;
    getSharedPreferences("aurelia_upi_observer", MODE_PRIVATE).edit().putBoolean("connected", false).apply();
    worker.shutdown();
    super.onDestroy();
  }

  private static final class ParsedCredit {
    final long amountPaise;
    final String utr;
    final String senderVpa;
    final String senderName;
    ParsedCredit(long amountPaise, String utr, String senderVpa, String senderName) {
      this.amountPaise = amountPaise;
      this.utr = utr;
      this.senderVpa = senderVpa;
      this.senderName = senderName;
    }
  }
}
