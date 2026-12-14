import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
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
