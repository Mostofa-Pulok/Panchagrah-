import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './reportStore';

export type AppUserStatus = 'active' | 'blocked';
export type AppUserRole = 'admin' | 'user';

export interface AppUserRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: AppUserRole;
  status: AppUserStatus;
  createdAt: Date | null;
  lastLoginAt: Date | null;
  updatedAt: Date | null;
}

function clampStr(val: string | null | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function toDate(val: unknown): Date | null {
  const ts = val as Timestamp | undefined;
  return ts?.toDate ? ts.toDate() : null;
}

function mapAppUser(data: Record<string, unknown>, fallbackId: string): AppUserRecord {
  return {
    uid: String(data.uid ?? fallbackId),
    email: String(data.email ?? ''),
    displayName: String(data.displayName ?? ''),
    photoURL: String(data.photoURL ?? ''),
    role: data.role === 'admin' ? 'admin' : 'user',
    status: data.status === 'blocked' ? 'blocked' : 'active',
    createdAt: toDate(data.createdAt),
    lastLoginAt: toDate(data.lastLoginAt),
    updatedAt: toDate(data.updatedAt),
  };
}

const inFlightLoginPromises = new Map<string, Promise<AppUserStatus>>();

export async function recordUserLogin(user: User, isAdmin: boolean): Promise<AppUserStatus> {
  if (!user.emailVerified || !user.email) {
    return 'active';
  }
  const existingPromise = inFlightLoginPromises.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = (async (): Promise<AppUserStatus> => {
    const ref = doc(db, 'app_users', user.uid);
    const path = `app_users/${user.uid}`;

    let snap;
    try {
      snap = await getDoc(ref);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    const safeDisplayName = clampStr(user.displayName || user.email?.split('@')[0], 120);
    const safePhoto = clampStr(user.photoURL, 400);
    const safeEmail = clampStr(user.email, 200);

    if (snap.exists()) {
      const existing = snap.data() as Record<string, unknown>;
      if (existing.status === 'blocked' && !isAdmin) {
        return 'blocked';
      }
      try {
        await updateDoc(ref, {
          displayName: safeDisplayName,
          photoURL: safePhoto,
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
      return existing.status === 'blocked' ? 'blocked' : 'active';
    }

    try {
      await setDoc(ref, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeDisplayName,
        photoURL: safePhoto,
        role: isAdmin ? 'admin' : 'user',
        status: 'active',
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }

    return 'active';
  })();

  inFlightLoginPromises.set(user.uid, promise);
  try {
    return await promise;
  } finally {
    inFlightLoginPromises.delete(user.uid);
  }
}

export function subscribeCurrentUserStatus(
  uid: string,
  onStatus: (status: AppUserStatus) => void
): Unsubscribe {
  const ref = doc(db, 'app_users', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onStatus('active');
        return;
      }
      const status = snap.data()?.status === 'blocked' ? 'blocked' : 'active';
      onStatus(status);
    },
    (error) => {
      console.error('User status listener error:', error);
    }
  );
}

export async function listAppUsers(): Promise<AppUserRecord[]> {
  const path = 'app_users';
  let snap;
  try {
    snap = await getDocs(query(collection(db, 'app_users'), limit(200)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }

  const users = snap.docs.map((d) => mapAppUser(d.data() as Record<string, unknown>, d.id));
  users.sort((a, b) => {
    const tA = a.lastLoginAt?.getTime() ?? 0;
    const tB = b.lastLoginAt?.getTime() ?? 0;
    return tB - tA;
  });
  return users;
}

export async function setUserBlockStatus(
  targetUid: string,
  nextStatus: AppUserStatus
): Promise<void> {
  const path = `app_users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'app_users', targetUid), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeAppUser(targetUid: string): Promise<void> {
  const path = `app_users/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'app_users', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
