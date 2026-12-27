import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth } from './auth';
import { db, handleFirestoreError, OperationType } from './reportStore';
import type {
  ServicingCategory,
  ServicingDiscountType,
  ServicingModelKit,
  ServicingSlotConfig,
} from '../utils/servicingEngine';
import { slugifyModelKey } from '../utils/servicingEngine';

const SERVICING_SNAPSHOT_ID = 'latest';
const MAX_MODEL_KITS = 250;
const LOCAL_DRAFTS_KEY = 'nitol_servicing_drafts_v1';

const VALID_CATEGORIES = new Set<ServicingCategory>([
  'engine_oil',
  'oil_filter',
  'fuel_filter',
  'air_filter',
  'extra',
]);

function clampStr(val: string | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function sanitizeSlot(slot: ServicingSlotConfig, idx: number): ServicingSlotConfig {
  const category: ServicingCategory = VALID_CATEGORIES.has(slot.category)
    ? slot.category
    : 'extra';
  const discountType: ServicingDiscountType =
    slot.discountType === 'amount' ? 'amount' : 'percent';
  const qty = Number.isFinite(slot.qty) && slot.qty >= 0 ? Math.min(999, slot.qty) : 1;
  const discountValue =
    Number.isFinite(slot.discountValue) && slot.discountValue >= 0
      ? discountType === 'percent'
        ? Math.min(100, slot.discountValue)
        : Math.min(1000000, slot.discountValue)
      : 0;

  return {
    id: clampStr(slot.id || `${category}_${idx + 1}`, 60),
    category,
    label: clampStr(slot.label || `Part ${idx + 1}`, 60),
    itemCode: clampStr(slot.itemCode, 60),
    description: clampStr(slot.description, 160),
    qty,
    discountType,
    discountValue,
  };
}

export async function loadSavedServicingKits(): Promise<Record<string, ServicingModelKit>> {
  const kitsPath = `public_servicing/${SERVICING_SNAPSHOT_ID}/model_kits`;
  let snap;
  try {
    snap = await getDocs(
      query(
        collection(db, 'public_servicing', SERVICING_SNAPSHOT_ID, 'model_kits'),
        where('isPublic', '==', true),
        limit(MAX_MODEL_KITS)
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, kitsPath);
  }

  const out: Record<string, ServicingModelKit> = {};
  for (const d of snap.docs) {
    const data = d.data() as Record<string, unknown>;
    const modelKey = clampStr(String(data.modelKey ?? d.id), 120);
    const modelName = clampStr(String(data.modelName ?? ''), 120);
    if (!modelKey || !modelName) continue;
    const rawSlots = Array.isArray(data.slots) ? (data.slots as ServicingSlotConfig[]) : [];
    const updatedAtTs = data.updatedAt as Timestamp | undefined;
    out[modelKey] = {
      modelKey,
      modelName,
      labourAmt: Math.max(0, Number(data.labourAmt ?? 0) || 0),
      notes: clampStr(String(data.notes ?? ''), 400),
      slots: rawSlots.slice(0, 24).map((s, idx) => sanitizeSlot(s, idx)),
      updatedAt: updatedAtTs?.toDate ? updatedAtTs.toDate() : null,
    };
  }
  return out;
}

export async function saveServicingModelKit(
  kit: Omit<ServicingModelKit, 'updatedAt'>
): Promise<ServicingModelKit> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to save servicing kits for everyone.');
  }

  const safeKey = slugifyModelKey(kit.modelKey || kit.modelName);
  const safeName = clampStr(kit.modelName, 120);
  const safeLabour =
    Number.isFinite(kit.labourAmt) && kit.labourAmt >= 0
      ? Math.min(1000000, kit.labourAmt)
      : 0;
  const safeNotes = clampStr(kit.notes, 400);
  const safeSlots = kit.slots.slice(0, 24).map((s, idx) => sanitizeSlot(s, idx));

  const parentRef = doc(db, 'public_servicing', SERVICING_SNAPSHOT_ID);
  const parentPath = `public_servicing/${SERVICING_SNAPSHOT_ID}`;

  let parentSnap;
  try {
    parentSnap = await getDoc(parentRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, parentPath);
  }

  const parentExists = parentSnap.exists();
  const prevCount = parentExists ? Number(parentSnap.data()?.kitCount ?? 0) : 0;

  if (!parentExists) {
    try {
      await setDoc(parentRef, {
        ownerId: user.uid,
        kitCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, parentPath);
    }
  }

  const kitRef = doc(db, 'public_servicing', SERVICING_SNAPSHOT_ID, 'model_kits', safeKey);
  const kitPath = `public_servicing/${SERVICING_SNAPSHOT_ID}/model_kits/${safeKey}`;
  let kitExists = false;
  try {
    const existingKit = await getDoc(kitRef);
    kitExists = existingKit.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, kitPath);
  }

  try {
    if (!kitExists) {
      await setDoc(kitRef, {
        ownerId: user.uid,
        isPublic: true,
        modelName: safeName,
        modelKey: safeKey,
        labourAmt: safeLabour,
        notes: safeNotes,
        slots: safeSlots,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(kitRef, {
        isPublic: true,
        modelName: safeName,
        labourAmt: safeLabour,
        notes: safeNotes,
        slots: safeSlots,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      kitExists ? OperationType.UPDATE : OperationType.CREATE,
      kitPath
    );
  }

  if (!kitExists) {
    try {
      await updateDoc(parentRef, {
        kitCount: Math.min(500, prevCount + 1),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // non-fatal counter update
    }
  }

  return {
    modelKey: safeKey,
    modelName: safeName,
    labourAmt: safeLabour,
    notes: safeNotes,
    slots: safeSlots,
    updatedAt: new Date(),
  };
}

export async function deleteServicingModelKit(modelKey: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to delete a saved servicing kit.');
  }
  const safeKey = slugifyModelKey(modelKey);
  const kitPath = `public_servicing/${SERVICING_SNAPSHOT_ID}/model_kits/${safeKey}`;
  try {
    await deleteDoc(doc(db, 'public_servicing', SERVICING_SNAPSHOT_ID, 'model_kits', safeKey));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, kitPath);
  }
}

export function loadLocalServicingDrafts(): Record<string, ServicingModelKit> {
  try {
    const raw = localStorage.getItem(LOCAL_DRAFTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ServicingModelKit>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, ServicingModelKit> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || !Array.isArray(v.slots)) continue;
      out[k] = {
        ...v,
        modelKey: k,
        slots: v.slots.slice(0, 24).map((s, idx) => sanitizeSlot(s, idx)),
        updatedAt: null,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalServicingDrafts(drafts: Record<string, ServicingModelKit>): void {
  try {
    localStorage.setItem(LOCAL_DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // ignore quota errors
  }
}
