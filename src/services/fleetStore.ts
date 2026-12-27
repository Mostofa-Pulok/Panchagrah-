import {
  collection,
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
import {
  normalizeCompanyName,
  normalizeFleetKey,
  type FleetCustomerRow,
  type ParsedFleetCustomers,
} from '../utils/fleetEngine';

const FLEET_SNAPSHOT_ID = 'latest';
const FLEET_CHUNK_SIZE = 200;
const MAX_FLEET_CHUNKS = 100;

interface StoredFleetRow {
  cn: string;
  vr?: string;
  ch?: string;
  en?: string;
  m?: string;
  fs?: number;
  cp?: string;
  ph?: string;
  em?: string;
  ad?: string;
  ca?: string;
  st?: string;
  nt?: string;
  ex?: Record<string, string>;
}

export interface PublishedFleetMetadata {
  ownerId: string;
  spreadsheetTitle: string;
  fleetCustomerTab: string;
  rowCount: number;
  chunkCount: number;
  headers: string[];
  extraHeaders: string[];
  syncVersion: number;
  updatedAt: Date | null;
}

export interface PublishedFleetBundle {
  metadata: PublishedFleetMetadata;
  parsedFleet: ParsedFleetCustomers | null;
}

function clampStr(val: string | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function loadPublishedFleet(): Promise<PublishedFleetBundle | null> {
  const metaPath = `public_fleet/${FLEET_SNAPSHOT_ID}`;
  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'public_fleet', FLEET_SNAPSHOT_ID));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  if (!metaSnap.exists()) {
    return null;
  }

  const d = metaSnap.data() as Record<string, unknown>;
  const syncVersion = typeof d.syncVersion === 'number' ? d.syncVersion : 1;
  const updatedAtTs = d.updatedAt as Timestamp | undefined;

  const metadata: PublishedFleetMetadata = {
    ownerId: String(d.ownerId ?? ''),
    spreadsheetTitle: String(d.spreadsheetTitle ?? ''),
    fleetCustomerTab: String(d.fleetCustomerTab ?? 'Fleet Customer'),
    rowCount: Number(d.rowCount ?? 0),
    chunkCount: Number(d.chunkCount ?? 0),
    headers: Array.isArray(d.headers) ? d.headers.map(String) : [],
    extraHeaders: Array.isArray(d.extraHeaders) ? d.extraHeaders.map(String) : [],
    syncVersion,
    updatedAt: updatedAtTs?.toDate ? updatedAtTs.toDate() : null,
  };

  if (metadata.chunkCount === 0) {
    return { metadata, parsedFleet: null };
  }

  const chunksPath = `public_fleet/${FLEET_SNAPSHOT_ID}/row_chunks`;
  let chunkDocs;
  try {
    chunkDocs = await getDocs(
      query(
        collection(db, 'public_fleet', FLEET_SNAPSHOT_ID, 'row_chunks'),
        where('syncVersion', '==', syncVersion),
        limit(MAX_FLEET_CHUNKS)
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chunksPath);
  }

  const sortedChunks = chunkDocs.docs
    .map((snap) => snap.data())
    .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

  const rows: FleetCustomerRow[] = [];
  let hasVehicleColumns = false;
  let seq = 0;

  for (const chunk of sortedChunks) {
    const chunkRows = Array.isArray(chunk.rows) ? (chunk.rows as StoredFleetRow[]) : [];
    for (const r of chunkRows) {
      seq += 1;
      const customerName = String(r.cn ?? '').trim() || 'Unnamed Fleet';
      const vehRegNo = String(r.vr ?? '').trim();
      const chassisNo = String(r.ch ?? '').trim();
      if (vehRegNo || chassisNo) hasVehicleColumns = true;

      const extra: Record<string, string> = {};
      if (r.ex && typeof r.ex === 'object') {
        for (const [k, v] of Object.entries(r.ex)) {
          if (k && v != null && String(v).trim()) {
            extra[k] = String(v).trim();
          }
        }
      }

      rows.push({
        id: `fleet_${seq}`,
        customerName,
        normalizedCustomer: normalizeCompanyName(customerName),
        vehRegNo,
        normalizedReg: normalizeFleetKey(vehRegNo),
        chassisNo,
        normalizedChassis: normalizeFleetKey(chassisNo),
        engineNo: String(r.en ?? '').trim(),
        model: String(r.m ?? '').trim(),
        fleetSize: Number(r.fs ?? 0) || 0,
        contactPerson: String(r.cp ?? '').trim(),
        phone: String(r.ph ?? '').trim(),
        email: String(r.em ?? '').trim(),
        address: String(r.ad ?? '').trim(),
        category: String(r.ca ?? '').trim(),
        status: String(r.st ?? '').trim(),
        notes: String(r.nt ?? '').trim(),
        extra,
      });
    }
  }

  return {
    metadata,
    parsedFleet: {
      rows,
      extraHeaders: metadata.extraHeaders,
      hasVehicleColumns,
      headerStatus: {
        tabName: metadata.fleetCustomerTab,
        headers: metadata.headers,
        rowCount: rows.length,
        missingColumns: [],
      },
    },
  };
}

export async function publishFleetSnapshot(params: {
  parsedFleet: ParsedFleetCustomers;
  spreadsheetTitle: string;
}): Promise<PublishedFleetMetadata> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to sync Fleet Customer data.');
  }

  const metaRef = doc(db, 'public_fleet', FLEET_SNAPSHOT_ID);
  const metaPath = `public_fleet/${FLEET_SNAPSHOT_ID}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(metaRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  const existsAlready = existingSnap.exists();
  const prevSyncVersion = existsAlready ? Number(existingSnap.data()?.syncVersion ?? 0) : 0;
  const nextSyncVersion = prevSyncVersion + 1;

  const sourceRows = params.parsedFleet.rows.slice(0, MAX_FLEET_CHUNKS * FLEET_CHUNK_SIZE);
  const compactRows: StoredFleetRow[] = sourceRows.map((r) => {
    const out: StoredFleetRow = { cn: clampStr(r.customerName, 200) || 'Unnamed Fleet' };
    if (r.vehRegNo) out.vr = clampStr(r.vehRegNo, 2000);
    if (r.chassisNo) out.ch = clampStr(r.chassisNo, 1200);
    if (r.engineNo) out.en = clampStr(r.engineNo, 1200);
    if (r.model) out.m = clampStr(r.model, 140);
    if (r.fleetSize > 0 && Number.isFinite(r.fleetSize)) out.fs = Math.round(r.fleetSize);
    if (r.contactPerson) out.cp = clampStr(r.contactPerson, 160);
    if (r.phone) out.ph = clampStr(r.phone, 120);
    if (r.email) out.em = clampStr(r.email, 160);
    if (r.address) out.ad = clampStr(r.address, 320);
    if (r.category) out.ca = clampStr(r.category, 80);
    if (r.status) out.st = clampStr(r.status, 60);
    if (r.notes) out.nt = clampStr(r.notes, 1000);

    const extraEntries = Object.entries(r.extra).slice(0, 20);
    if (extraEntries.length > 0) {
      const ex: Record<string, string> = {};
      for (const [k, v] of extraEntries) {
        const ck = clampStr(k, 80);
        const cv = clampStr(v, 1000);
        if (ck && cv) ex[ck] = cv;
      }
      if (Object.keys(ex).length > 0) out.ex = ex;
    }
    return out;
  });

  const chunks = chunkArray(compactRows, FLEET_CHUNK_SIZE).slice(0, MAX_FLEET_CHUNKS);
  const safeTitle = clampStr(params.spreadsheetTitle, 200);
  const safeTab = clampStr(params.parsedFleet.headerStatus.tabName || 'Fleet Customer', 100);
  const safeHeaders = params.parsedFleet.headerStatus.headers
    .slice(0, 40)
    .map((h: string) => clampStr(h, 100));
  const safeExtraHeaders = params.parsedFleet.extraHeaders
    .slice(0, 20)
    .map((h) => clampStr(h, 100));

  if (!existsAlready) {
    try {
      await setDoc(metaRef, {
        ownerId: user.uid,
        spreadsheetTitle: safeTitle,
        fleetCustomerTab: safeTab,
        rowCount: 0,
        chunkCount: 0,
        headers: safeHeaders,
        extraHeaders: safeExtraHeaders,
        syncVersion: nextSyncVersion,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, metaPath);
    }
  }

  for (let i = 0; i < chunks.length; i++) {
    const chunkId = `chunk_${i}`;
    const chunkPath = `public_fleet/${FLEET_SNAPSHOT_ID}/row_chunks/${chunkId}`;
    try {
      await setDoc(doc(db, 'public_fleet', FLEET_SNAPSHOT_ID, 'row_chunks', chunkId), {
        ownerId: user.uid,
        chunkIndex: i,
        syncVersion: nextSyncVersion,
        rows: chunks[i],
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }

  try {
    await updateDoc(metaRef, {
      spreadsheetTitle: safeTitle,
      fleetCustomerTab: safeTab,
      rowCount: compactRows.length,
      chunkCount: chunks.length,
      headers: safeHeaders,
      extraHeaders: safeExtraHeaders,
      syncVersion: nextSyncVersion,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, metaPath);
  }

  return {
    ownerId: user.uid,
    spreadsheetTitle: safeTitle,
    fleetCustomerTab: safeTab,
    rowCount: compactRows.length,
    chunkCount: chunks.length,
    headers: safeHeaders,
    extraHeaders: safeExtraHeaders,
    syncVersion: nextSyncVersion,
    updatedAt: new Date(),
  };
}
