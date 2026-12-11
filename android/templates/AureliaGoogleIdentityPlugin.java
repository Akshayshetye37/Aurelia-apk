package com.aurelia.pms;

import android.app.Activity;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.auth.UserInfo;
import java.util.concurrent.Executor;

/**
 * Google-only identity bridge for Google Mode.
 *
 * Local Mode never requires this plugin. Google ID tokens are exchanged
 * directly with Firebase Auth and are never returned to the WebView or stored
 * in browser state. No phone/email OTP or Aurelia password flow exists here.
 */
@CapacitorPlugin(name = "AureliaGoogleIdentity")
public final class AureliaGoogleIdentityPlugin extends Plugin {
  private static String googleSubject(FirebaseUser user) {
    if (user == null) return "";
    for (UserInfo provider : user.getProviderData()) {
      if ("google.com".equals(provider.getProviderId())) {
        String subject = provider.getUid();
        if (subject != null && !subject.isEmpty()) return subject;
      }
    }
    return "";
  }

  private static JSObject userPayload(FirebaseUser user) {
    JSObject result = new JSObject();
    result.put("available", true);
    result.put("signedIn", user != null);
    if (user != null) {
      result.put("email", user.getEmail() == null ? "" : user.getEmail());
      result.put("displayName", user.getDisplayName() == null ? "" : user.getDisplayName());
      result.put("googleSubject", googleSubject(user));
    } else {
      result.put("googleSubject", "");
    }
    return result;
  }

  /** Returns only a bounded diagnostic code; never expose provider messages or credential data. */
  private static String credentialFailureCode(GetCredentialException error) {
    Throwable current = error;
    for (int depth = 0; current != null && depth < 6; depth++) {
      if ("com.google.android.gms.common.api.ApiException".equals(current.getClass().getName())) {
        try {
          Object rawStatus = current.getClass().getMethod("getStatusCode").invoke(current);
          if (rawStatus instanceof Number) {
            int status = ((Number) rawStatus).intValue();
            if (status == 10) return "GOOGLE_DEVELOPER_ERROR";
            if (status == 16) return "GOOGLE_API_CANCELLED";
            return "GOOGLE_API_STATUS_" + status;
          }
        } catch (ReflectiveOperationException ignored) {
          return "GOOGLE_API_STATUS_UNAVAILABLE";
        }
      }
      Throwable next = current.getCause();
      if (next == current) break;
      current = next;
    }
    return error == null ? "GOOGLE_CREDENTIAL_UNKNOWN" : error.getClass().getSimpleName();
  }

  @PluginMethod
  public void getCurrentUser(PluginCall call) {
    try {
      call.resolve(userPayload(FirebaseAuth.getInstance().getCurrentUser()));
    } catch (Exception error) {
      JSObject result = new JSObject();
      result.put("available", false);
      result.put("signedIn", false);
      call.resolve(result);
    }
  }

  @PluginMethod
  public void signIn(PluginCall call) {
    final Activity activity = getActivity();
    final Context context = getContext();
    if (activity == null || context == null) {
      call.reject("Google sign-in is unavailable in the current Android activity.");
      return;
    }

    final CredentialManager credentialManager;
    final GetCredentialRequest request;
    final Executor mainExecutor = command -> new Handler(Looper.getMainLooper()).post(command);
    try {
      credentialManager = CredentialManager.create(context);
      String webClientId = context.getString(R.string.default_web_client_id);
      if (webClientId == null || webClientId.trim().isEmpty()) {
        call.reject("Google sign-in is not configured for this Android build.");
        return;
      }
      // This method is invoked only after the user taps the explicit
      // "Continue with Google" button. Use Google's button flow so the
      // account chooser can add or re-authenticate an account when the
      // bottom-sheet flow has no eligible signed-in credential.
      GetSignInWithGoogleOption googleOption =
          new GetSignInWithGoogleOption.Builder(webClientId)
              .build();
      request = new GetCredentialRequest.Builder()
          .addCredentialOption(googleOption)
          .build();
    } catch (Exception configurationError) {
      call.reject("Google sign-in is not configured for this Android build.");
      return;
    }

    credentialManager.getCredentialAsync(
        activity,
        request,
        null,
        mainExecutor,
        new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
          @Override
          public void onResult(GetCredentialResponse response) {
            try {
              Credential credential = response.getCredential();
              if (!(credential instanceof CustomCredential)
                  || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                call.reject("Google did not return a supported sign-in credential.");
                return;
              }

              GoogleIdTokenCredential googleToken =
                  GoogleIdTokenCredential.createFrom(((CustomCredential) credential).getData());
              String idToken = googleToken.getIdToken();
              if (idToken == null || idToken.isEmpty()) {
                call.reject("Google returned an empty identity token.");
                return;
              }

              AuthCredential firebaseCredential = GoogleAuthProvider.getCredential(idToken, null);
              FirebaseAuth.getInstance().signInWithCredential(firebaseCredential)
                  .addOnCompleteListener(activity, task -> {
                    if (!task.isSuccessful()) {
                      // Never log or return the Google ID token or Firebase credential.
                      Exception failure = task.getException();
                      String code = failure instanceof FirebaseAuthException
                          ? ((FirebaseAuthException) failure).getErrorCode()
                          : failure == null ? "FIREBASE_AUTH_FAILED" : failure.getClass().getSimpleName();
                      android.util.Log.e("AureliaGoogleIdentity", "Firebase Google sign-in failed: " + code);
                      call.reject("Firebase Google account verification failed (" + code + "). Check the Firebase Google provider and Android/Web OAuth client configuration.", code);
                      return;
                    }
                    FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
                    if (user == null || user.getUid() == null || user.getUid().isEmpty() || googleSubject(user).isEmpty()) {
                      FirebaseAuth.getInstance().signOut();
                      call.reject("Firebase did not return a verified Google account.");
                      return;
                    }
                    call.resolve(userPayload(user));
                  });
            } catch (Exception error) {
              String code = error.getClass().getSimpleName();
              android.util.Log.e("AureliaGoogleIdentity", "Google credential processing failed: " + code);
              call.reject("Google credential processing failed (" + code + ").", code);
            }
          }

          @Override
          public void onError(GetCredentialException error) {
            String type = error == null ? "CREDENTIAL_UNKNOWN" : String.valueOf(error.getType());
            String safeType = type.matches("[A-Za-z0-9_.-]{1,100}") ? type : "CREDENTIAL_PROVIDER_FAILED";
            String exceptionType = error == null ? "UnknownCredentialException" : error.getClass().getSimpleName();
            String diagnosticCode = credentialFailureCode(error);
            android.util.Log.w("AureliaGoogleIdentity", "Credential Manager sign-in failed: "
                + exceptionType + " (" + safeType + "), diagnostic=" + diagnosticCode);

            // Status 10 is a developer configuration error, not user cancellation.
            // Never log exception messages, tokens, account identifiers, or credentials.
            if ("GOOGLE_DEVELOPER_ERROR".equals(diagnosticCode)) {
              call.reject("Google sign-in configuration error (GOOGLE_DEVELOPER_ERROR). Verify the installed APK signing certificate, Android package name and Web OAuth client.", "GOOGLE_DEVELOPER_ERROR");
              return;
            }
            if (error instanceof GetCredentialCancellationException) {
              call.reject("Google sign-in was cancelled. No account or PMS data was changed.", "GOOGLE_CREDENTIAL_CANCELLED");
              return;
            }
            if (error instanceof NoCredentialException) {
              call.reject("No eligible Google sign-in credential was returned. Add or re-authenticate a Google account on this device, then try again.", "GOOGLE_NO_CREDENTIAL");
              return;
            }
            call.reject("Google Credential Manager failed (" + exceptionType + ", " + safeType + ", " + diagnosticCode + "). Check Google Play services and the app's OAuth configuration.", "GOOGLE_CREDENTIAL_MANAGER_FAILED");
          }
        });
  }


  @PluginMethod
  public void signOut(PluginCall call) {
    try {
      FirebaseAuth.getInstance().signOut();
    } catch (Exception error) {
      call.reject("Could not sign out of the Google account.");
      return;
    }

    Activity activity = getActivity();
    if (activity == null) {
      call.resolve(userPayload(null));
      return;
    }

    try {
      Executor mainExecutor = command -> new Handler(Looper.getMainLooper()).post(command);
      CredentialManager.create(getContext()).clearCredentialStateAsync(
          new ClearCredentialStateRequest(),
          null,
          mainExecutor,
          new CredentialManagerCallback<Void, ClearCredentialException>() {
            @Override
            public void onResult(Void result) {
              call.resolve(userPayload(null));
            }

            @Override
            public void onError(ClearCredentialException error) {
              // Firebase Auth is already signed out. A provider cache clear
              // failure must not restore the authenticated Firebase session.
              JSObject result = userPayload(null);
              result.put("credentialStateCleared", false);
              call.resolve(result);
            }
          });
    } catch (Exception error) {
      JSObject result = userPayload(null);
      result.put("credentialStateCleared", false);
      call.resolve(result);
    }
  }
}
