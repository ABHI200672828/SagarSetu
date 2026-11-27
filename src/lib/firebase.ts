import { FirebaseError, initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';

const [firebaseConfig] = Object.values(import.meta.glob<FirebaseOptions & { firestoreDatabaseId?: string }>(
  '../../firebase-applet-config.json',
  { eager: true, import: 'default' }
));
const app = firebaseConfig?.apiKey && firebaseConfig.projectId && firebaseConfig.projectId !== 'remixed-project-id'
  ? initializeApp(firebaseConfig)
  : null;
export const db = app ? getFirestore(app, firebaseConfig.firestoreDatabaseId ?? '(default)') : null;
export const auth = app ? getAuth(app) : null;
export const googleSignInAvailable = Boolean(auth);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function signInWithGooglePopup(): Promise<string> {
  if (!auth) throw new Error('Google sign-in is not configured.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const credential = await signInWithPopup(auth, provider);
    return await credential.user.getIdToken();
  } catch (error) {
    if (error instanceof FirebaseError && error.code === 'auth/unauthorized-domain') {
      throw new Error(
        `Google sign-in is unavailable on ${window.location.hostname}. Ask a Firebase project admin to add this hostname under Authentication → Settings → Authorized domains.`
      );
    }
    throw error;
  }
}

export async function signOutFirebase(): Promise<void> {
  if (!auth) return;
  try {
    await signOut(auth);
  } catch {
    // Ignore if not signed into Firebase Auth
  }
}
