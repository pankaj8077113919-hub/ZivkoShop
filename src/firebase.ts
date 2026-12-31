import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import { Analytics, getAnalytics, isSupported, logEvent } from 'firebase/analytics';
import { getAuth } from 'firebase/auth';
import {
  doc,
  Firestore,
  getDoc,
  getFirestore,
  initializeFirestore,
  setLogLevel,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

// Firebase configuration for ZivkoShop
export const firebaseConfig = {
  apiKey: 'AIzaSyC9GOAZJSml0VeyjIYUb_fGyGVFHMY1URw',
  authDomain: 'pankaj-mega-mart.firebaseapp.com',
  projectId: 'pankaj-mega-mart',
  storageBucket: 'pankaj-mega-mart.firebasestorage.app',
  messagingSenderId: '277067026986',
  appId: '1:277067026986:web:111329f1292b014c566953',
  measurementId: 'G-2NLSCYK2F9',
};

export const app: FirebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Suppress noisy SDK offline reconnect logs in restricted iframe/sandbox networks
setLogLevel('silent');

function createResilientFirestore(firebaseApp: FirebaseApp): Firestore {
  try {
    return initializeFirestore(firebaseApp, {
      experimentalAutoDetectLongPolling: true,
      ignoreUndefinedProperties: true,
    });
  } catch {
    return getFirestore(firebaseApp);
  }
}

export const db: Firestore = createResilientFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);

let analyticsInstance: Analytics | null = null;

export const analyticsReady: Promise<Analytics | null> =
  typeof window !== 'undefined'
    ? isSupported()
        .then((supported) => {
          if (supported) {
            analyticsInstance = getAnalytics(app);
            return analyticsInstance;
          }
          return null;
        })
        .catch(() => null)
    : Promise.resolve(null);

export function trackStoreEvent(
  eventName: string,
  params?: Record<string, string | number | boolean>
): void {
  if (analyticsInstance) {
    try {
      logEvent(analyticsInstance, eventName, params);
    } catch {
      // Ignore analytics errors (e.g., ad-blockers)
    }
    return;
  }

  analyticsReady
    .then((analytics) => {
      if (!analytics) return;
      try {
        logEvent(analytics, eventName, params);
      } catch {
        // Ignore analytics errors
      }
    })
    .catch(() => {
      // Ignore analytics init errors
    });
}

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

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
}

export function reportFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  const msg = errInfo.error.toLowerCase();
  const isTransientOffline =
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('failed to get document');
  if (!isTransientOffline) {
    console.warn('Firestore sync notice:', errInfo.error);
  }
  return errInfo;
}

let connectionChecked = false;

export async function testFirestoreConnection(): Promise<boolean> {
  if (connectionChecked) return true;
  connectionChecked = true;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    const result = await Promise.race<boolean>([
      getDoc(doc(db, 'storeConfig', 'settings')).then(() => true),
      new Promise<boolean>((resolve) =>
        globalThis.setTimeout(() => resolve(false), 5000)
      ),
    ]);
    return result;
  } catch {
    // Operate seamlessly with local cache until Firestore connection is available
    return false;
  }
}
