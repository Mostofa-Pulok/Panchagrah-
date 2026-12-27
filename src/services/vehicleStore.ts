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
import type { JobCardLookupEntry } from '../types';
import {
  compactJobCardKey,
  normalizeJobCard,
  parseSheetDate,
  toIsoDate,
  type ParsedOpenJobCards,
} from '../utils/reportEngine';

const VEHICLE_SNAPSHOT_ID = 'latest';
const JOBCARD_CHUNK_SIZE = 250;
const MAX_JOBCARD_CHUNKS = 200;

interface StoredJobCardRow {
  sl?: string;
  jc: string;
  st?: string;
  jd?: string;
  iso?: string;
  cn?: string;
  m?: string;
  vr?: string;
  km?: number;
  rkm?: string;
  en?: string;
  ch?: string;
  fg?: string;
  cs?: string;
  bs?: string;
  la?: number;
  sa?: number;
}

export interface PublishedVehicleMetadata {
  ownerId: string;
  spreadsheetTitle: string;
  openJobCardTab: string;
  jobCardCount: number;
  chunkCount: number;
  headers: string[];
  syncVersion: number;
  updatedAt: Date | null;
}

export interface PublishedVehicleBundle {
  metadata: PublishedVehicleMetadata;
  parsedOpenJobCards: ParsedOpenJobCards | null;
}

function clampStr(val: string | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function clampIsoDate(val: string | null | undefined): string {
  const s = (val ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function loadPublishedVehicles(): Promise<PublishedVehicleBundle | null> {
  const metaPath = `vehicle_snapshots/${VEHICLE_SNAPSHOT_ID}`;
  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'vehicle_snapshots', VEHICLE_SNAPSHOT_ID));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  if (!metaSnap.exists()) {
    return null;
  }

  const d = metaSnap.data() as Record<string, unknown>;
  const syncVersion = typeof d.syncVersion === 'number' ? d.syncVersion : 1;
  const updatedAtTs = d.updatedAt as Timestamp | undefined;

  const metadata: PublishedVehicleMetadata = {
    ownerId: String(d.ownerId ?? ''),
    spreadsheetTitle: String(d.spreadsheetTitle ?? ''),
    openJobCardTab: String(d.openJobCardTab ?? 'All Open JobCard'),
    jobCardCount: Number(d.jobCardCount ?? 0),
    chunkCount: Number(d.chunkCount ?? 0),
    headers: Array.isArray(d.headers) ? d.headers.map(String) : [],
    syncVersion,
    updatedAt: updatedAtTs?.toDate ? updatedAtTs.toDate() : null,
  };

  if (metadata.chunkCount === 0) {
    return { metadata, parsedOpenJobCards: null };
  }

  const chunksPath = `vehicle_snapshots/${VEHICLE_SNAPSHOT_ID}/jobcard_chunks`;
  let chunkDocs;
  try {
    chunkDocs = await getDocs(
      query(
        collection(db, 'vehicle_snapshots', VEHICLE_SNAPSHOT_ID, 'jobcard_chunks'),
        where('syncVersion', '==', syncVersion),
        limit(MAX_JOBCARD_CHUNKS)
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chunksPath);
  }

  const sortedChunks = chunkDocs.docs
    .map((snap) => snap.data())
    .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

  const entries: JobCardLookupEntry[] = [];
  const byJobCard = new Map<string, JobCardLookupEntry>();
  const byCompactJobCard = new Map<string, JobCardLookupEntry>();

  for (const chunk of sortedChunks) {
    const rows = Array.isArray(chunk.rows) ? (chunk.rows as StoredJobCardRow[]) : [];
    for (const r of rows) {
      const jobCardNo = String(r.jc ?? '');
      const normalizedJobCard = normalizeJobCard(jobCardNo);
      const compactJobCard = compactJobCardKey(jobCardNo);
      const jobDate = String(r.jd ?? '');
      const isoRaw = clampIsoDate(r.iso);
      const parsedDate = !isoRaw && jobDate ? parseSheetDate(jobDate) : null;

      const entry: JobCardLookupEntry = {
        sl: String(r.sl ?? ''),
        jobCardNo,
        normalizedJobCard,
        compactJobCard,
        serviceType: String(r.st ?? ''),
        jobDate,
        isoDate: isoRaw || (parsedDate ? toIsoDate(parsedDate) : null),
        customerName: String(r.cn ?? ''),
        model: String(r.m ?? ''),
        vehRegNo: String(r.vr ?? ''),
        rawKm: String(r.rkm ?? (r.km ? String(r.km) : '')),
        km: Number(r.km ?? 0) || 0,
        engineNo: String(r.en ?? ''),
        chassisNo: String(r.ch ?? ''),
        floorGroup: String(r.fg ?? ''),
        closeStatus: String(r.cs ?? ''),
        billStatus: String(r.bs ?? ''),
        labourAmt: Number(r.la ?? 0) || 0,
        spareAmt: Number(r.sa ?? 0) || 0,
      };

      entries.push(entry);
      if (normalizedJobCard) {
        const existing = byJobCard.get(normalizedJobCard);
        if (!existing || (!existing.model && entry.model)) {
          byJobCard.set(normalizedJobCard, entry);
        }
      }
      if (compactJobCard) {
        const existingCompact = byCompactJobCard.get(compactJobCard);
        if (!existingCompact || (!existingCompact.model && entry.model)) {
          byCompactJobCard.set(compactJobCard, entry);
        }
      }
    }
  }

  return {
    metadata,
    parsedOpenJobCards: {
      entries,
      byJobCard,
      byCompactJobCard,
      headerStatus: {
        tabName: metadata.openJobCardTab,
        headers: metadata.headers,
        rowCount: entries.length,
        missingColumns: [],
      },
    },
  };
}

export async function publishVehicleSnapshot(params: {
  parsedOpenJobCards: ParsedOpenJobCards;
  spreadsheetTitle: string;
}): Promise<PublishedVehicleMetadata> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to sync Vehicle Info.');
  }

  const metaRef = doc(db, 'vehicle_snapshots', VEHICLE_SNAPSHOT_ID);
  const metaPath = `vehicle_snapshots/${VEHICLE_SNAPSHOT_ID}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(metaRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  const existsAlready = existingSnap.exists();
  const prevSyncVersion = existsAlready ? Number(existingSnap.data()?.syncVersion ?? 0) : 0;
  const nextSyncVersion = prevSyncVersion + 1;

  const entries = params.parsedOpenJobCards.entries.slice(0, MAX_JOBCARD_CHUNKS * JOBCARD_CHUNK_SIZE);
  const compactRows: StoredJobCardRow[] = entries.map((e) => {
    const row: StoredJobCardRow = {
      jc: clampStr(e.jobCardNo, 60),
    };
    if (e.sl) row.sl = clampStr(e.sl, 20);
    if (e.serviceType) row.st = clampStr(e.serviceType, 80);
    if (e.jobDate) row.jd = clampStr(e.jobDate, 40);
    const iso = clampIsoDate(e.isoDate);
    if (iso) row.iso = iso;
    if (e.customerName) row.cn = clampStr(e.customerName, 120);
    if (e.model) row.m = clampStr(e.model, 80);
    if (e.vehRegNo) row.vr = clampStr(e.vehRegNo, 60);
    if (e.km && Number.isFinite(e.km)) row.km = e.km;
    if (e.rawKm) row.rkm = clampStr(e.rawKm, 30);
    if (e.engineNo) row.en = clampStr(e.engineNo, 60);
    if (e.chassisNo) row.ch = clampStr(e.chassisNo, 60);
    if (e.floorGroup) row.fg = clampStr(e.floorGroup, 60);
    if (e.closeStatus) row.cs = clampStr(e.closeStatus, 40);
    if (e.billStatus) row.bs = clampStr(e.billStatus, 40);
    if (e.labourAmt && Number.isFinite(e.labourAmt)) row.la = e.labourAmt;
    if (e.spareAmt && Number.isFinite(e.spareAmt)) row.sa = e.spareAmt;
    return row;
  });

  const chunks = chunkArray(compactRows, JOBCARD_CHUNK_SIZE).slice(0, MAX_JOBCARD_CHUNKS);
  const safeTitle = clampStr(params.spreadsheetTitle, 200);
  const safeTab = clampStr(params.parsedOpenJobCards.headerStatus.tabName || 'All Open JobCard', 100);
  const safeHeaders = params.parsedOpenJobCards.headerStatus.headers
    .slice(0, 40)
    .map((h) => clampStr(h, 100));

  if (!existsAlready) {
    try {
      await setDoc(metaRef, {
        ownerId: user.uid,
        spreadsheetTitle: safeTitle,
        openJobCardTab: safeTab,
        jobCardCount: 0,
        chunkCount: 0,
        headers: safeHeaders,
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
    const chunkPath = `vehicle_snapshots/${VEHICLE_SNAPSHOT_ID}/jobcard_chunks/${chunkId}`;
    try {
      await setDoc(doc(db, 'vehicle_snapshots', VEHICLE_SNAPSHOT_ID, 'jobcard_chunks', chunkId), {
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
      openJobCardTab: safeTab,
      jobCardCount: compactRows.length,
      chunkCount: chunks.length,
      headers: safeHeaders,
      syncVersion: nextSyncVersion,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, metaPath);
  }

  return {
    ownerId: user.uid,
    spreadsheetTitle: safeTitle,
    openJobCardTab: safeTab,
    jobCardCount: compactRows.length,
    chunkCount: chunks.length,
    headers: safeHeaders,
    syncVersion: nextSyncVersion,
    updatedAt: new Date(),
  };
}
