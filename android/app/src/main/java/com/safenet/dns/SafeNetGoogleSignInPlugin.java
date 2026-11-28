package com.safenet.dns;

import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

@CapacitorPlugin(name = "SafeNetGoogleSignIn")
public class SafeNetGoogleSignInPlugin extends Plugin {
    @PluginMethod
    public void signIn(PluginCall call) {
        String clientId = call.getString("serverClientId", "").trim();
        if (clientId.isEmpty() || clientId.length() > 512) {
            call.reject("Google sign-in is not configured for this app.");
            return;
        }

        GetGoogleIdOption googleOption = new GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(clientId)
            .build();
        GetCredentialRequest request = new GetCredentialRequest.Builder()
            .addCredentialOption(googleOption)
            .build();
        CredentialManager manager = CredentialManager.create(getContext());

        manager.getCredentialAsync(
            getActivity(),
            request,
            null,
            getActivity().getMainExecutor(),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Credential credential = response.getCredential();
                    if (!(credential instanceof CustomCredential)
                        || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(
                            ((CustomCredential) credential).getType())) {
                        call.reject("Google did not return a supported sign-in credential.");
                        return;
                    }
                    try {
                        GoogleIdTokenCredential googleCredential =
                            GoogleIdTokenCredential.createFrom(((CustomCredential) credential).getData());
                        JSObject result = new JSObject();
                        result.put("idToken", googleCredential.getIdToken());
                        call.resolve(result);
                    } catch (Exception error) {
                        call.reject("Google sign-in returned an invalid credential.", error);
                    }
                }

                @Override
                public void onError(GetCredentialException error) {
                    call.reject("Google sign-in was cancelled or could not complete.", error);
                }
            }
        );
    }

    @PluginMethod
    public void clearCredentialState(PluginCall call) {
        CredentialManager manager = CredentialManager.create(getContext());
        manager.clearCredentialStateAsync(
            new ClearCredentialStateRequest(),
            null,
            getActivity().getMainExecutor(),
            new CredentialManagerCallback<Void, androidx.credentials.exceptions.ClearCredentialException>() {
                @Override
                public void onResult(Void result) {
                    call.resolve();
                }

                @Override
                public void onError(androidx.credentials.exceptions.ClearCredentialException error) {
                    call.reject("Google sign-in state could not be cleared.", error);
                }
            }
        );
    }
}
