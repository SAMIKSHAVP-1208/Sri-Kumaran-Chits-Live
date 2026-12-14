import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  linkWithCredential,
  reauthenticateWithPopup,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Explicitly enforce browserLocalPersistence so returning users remain logged in
// across page refreshes and browser restarts until they explicitly sign out.
export const authPersistenceReady = setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.error('Failed to configure Firebase browserLocalPersistence:', err);
});

export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogle() {
  await authPersistenceReady;
  return signInWithPopup(auth, googleAuthProvider);
}

export async function signInWithEmail(email: string, password: string) {
  await authPersistenceReady;
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function signUpWithEmail(email: string, password: string, fullName: string) {
  await authPersistenceReady;
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const cleanName = fullName.trim();
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName });
  }
  return cred;
}

export async function linkAppPassword(newPassword: string) {
  await authPersistenceReady;
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Sign in with an active email account before setting an app password.');
  }
  const credential = EmailAuthProvider.credential(user.email, newPassword);
  try {
    await linkWithCredential(user, credential);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/requires-recent-login') {
      await reauthenticateWithPopup(user, googleAuthProvider);
      await linkWithCredential(user, EmailAuthProvider.credential(user.email, newPassword));
      return;
    }
    throw err;
  }
}

export async function sendAppPasswordReset(email: string) {
  await authPersistenceReady;
  return sendPasswordResetEmail(auth, email.trim());
}

export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await authPersistenceReady;
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to continue.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
