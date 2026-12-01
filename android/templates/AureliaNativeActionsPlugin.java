package com.aurelia.pms;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import android.speech.tts.TextToSpeech;
import java.util.Locale;
import org.json.JSONObject;

/** Native actions use Capacitor's plugin bridge, never addJavascriptInterface. */
@CapacitorPlugin(name = "AureliaNativeActions")
public final class AureliaNativeActionsPlugin extends Plugin {
  private static final int MAX_MESSAGE_CHARS = 32 * 1024 * 1024;
  private volatile TextToSpeech paymentAnnouncer;
  private volatile boolean paymentAnnouncerReady;


  @Override public void load() {
    super.load();
    paymentAnnouncer = new TextToSpeech(getContext(), status -> {
      TextToSpeech engine = paymentAnnouncer;
      if (engine == null || status != TextToSpeech.SUCCESS) return;
      int language = engine.setLanguage(new Locale("en", "IN"));
      if (language == TextToSpeech.LANG_MISSING_DATA || language == TextToSpeech.LANG_NOT_SUPPORTED) {
        language = engine.setLanguage(Locale.getDefault());
      }
      paymentAnnouncerReady = language != TextToSpeech.LANG_MISSING_DATA &&
          language != TextToSpeech.LANG_NOT_SUPPORTED;
      engine.setSpeechRate(0.95f);
    });
  }

  @PluginMethod public void announcePayment(PluginCall call) {
    String message = call.getString("message");
    if (message == null || message.trim().isEmpty() || message.length() > 320) {
      call.reject("Payment announcement text is invalid.", "AURELIA_UPI_ANNOUNCEMENT_INVALID");
      return;
    }
    if (getActivity() == null) {
      call.reject("Aurelia native host is unavailable.", "AURELIA_NATIVE_HOST_UNAVAILABLE");
      return;
    }
    getActivity().runOnUiThread(() -> {
      TextToSpeech engine = paymentAnnouncer;
      if (engine == null || !paymentAnnouncerReady) {
        call.reject("Android text-to-speech is not ready on this device.", "AURELIA_UPI_ANNOUNCEMENT_UNAVAILABLE");
        return;
      }
      int result = engine.speak(message, TextToSpeech.QUEUE_ADD, null,
          "aurelia_upi_payment_" + System.currentTimeMillis());
      if (result == TextToSpeech.ERROR) {
        call.reject("Android could not announce the matched payment.", "AURELIA_UPI_ANNOUNCEMENT_FAILED");
      } else {
        JSObject response = new JSObject();
        response.put("announced", true);
        call.resolve(response);
      }
    });
  }

  @Override protected void handleOnDestroy() {
    paymentAnnouncerReady = false;
    TextToSpeech engine = paymentAnnouncer;
    paymentAnnouncer = null;
    if (engine != null) engine.shutdown();
    super.handleOnDestroy();
  }

  @PluginMethod public void postMessage(PluginCall call) {
    String raw = call.getString("message");
    if (raw == null || raw.isEmpty() || raw.length() > MAX_MESSAGE_CHARS) {
      call.reject("Native action message is missing or exceeds the size limit.", "AURELIA_NATIVE_INVALID_MESSAGE");
      return;
    }
    if (!(getActivity() instanceof MainActivity)) {
      call.reject("Aurelia native host is unavailable.", "AURELIA_NATIVE_HOST_UNAVAILABLE");
      return;
    }
    try {
      JSONObject request = new JSONObject(raw);
      String type = request.optString("type", "");
      if (!type.matches("photoStore|photoLoad|photoArchive|photoRestore|chooseDeviceBackupFolder|recognizeId|deviceBackupStatus|recoverLatestBackup|backupDeviceNow|openUrl|openNotificationAccessSettings|shareText|printInvoice|shareInvoicePng|shareImage|saveFile")) {
        call.reject("Unsupported native action.", "AURELIA_NATIVE_UNSUPPORTED_ACTION");
        return;
      }
      ((MainActivity) getActivity()).handleAureliaNativeMessage(raw);
      JSObject result = new JSObject();
      result.put("accepted", true);
      result.put("type", type);
      call.resolve(result);
    } catch (Exception error) {
      call.reject("Native action request was rejected.", "AURELIA_NATIVE_INVALID_MESSAGE", error);
    }
  }
}
