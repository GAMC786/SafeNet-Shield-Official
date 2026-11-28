import { registerPlugin } from "@capacitor/core";

type GoogleSignInPlugin = {
  signIn(options: { serverClientId: string }): Promise<{ idToken: string }>;
  clearCredentialState(): Promise<void>;
};

const nativeGoogleSignIn = registerPlugin<GoogleSignInPlugin>("SafeNetGoogleSignIn");

export async function getNativeGoogleIdToken(serverClientId: string) {
  const result = await nativeGoogleSignIn.signIn({ serverClientId });
  if (!result.idToken) throw new Error("Google did not return a sign-in token.");
  return result.idToken;
}

export async function clearNativeGoogleCredentialState() {
  await nativeGoogleSignIn.clearCredentialState();
}
