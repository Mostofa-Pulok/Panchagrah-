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
import type { GoodwillGroupKey } from '../types';
import type {
  GoodwillModelGroupEntry,
  GoodwillRevenueEntry,
  ParsedRevenueReport,
} from '../utils/goodwillEngine';

const GOODWILL_SNAPSHOT_ID = 'latest';
const GOODWILL_CHUNK_SIZE = 250;
const MAX_GOODWILL_CHUNKS = 150;

interface StoredGoodwillRow {
  k: 'r' | 'g';
  // Revenue row fields (k === 'r')
  src?: 'l' | 'p';
  rj?: string;
  jc?: string;
  amt?: number;
  dt?: string;
  iso?: string;
  // Model group mapping fields (k === 'g')
  m?: string;
  nm?: string;
  cm?: string;
  grp?: GoodwillGroupKey;
  rg?: string;
}

export interface PublishedGoodwillMetadata {
  ownerId: string;
  spreadsheetTitle: string;
  revenueReportTab: string;
  aceMappingTab: string;
  rowCount: number;
  modelGroupCount: number;
  chunkCount: number;
  minIsoDate: string;
  maxIsoDate: string;
  headers: string[];
  syncVersion: number;
  updatedAt: Date | null;
}

export interface PublishedGoodwillBundle {
  metadata: PublishedGoodwillMetadata;
  parsedRevenue: ParsedRevenueReport | null;
  modelGroups: GoodwillModelGroupEntry[];
}

function clampStr(val: string | undefined, maxLen: number): string {
  return (val ?? '').trim().slice(0, maxLen);
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export async function loadPublishedGoodwill(): Promise<PublishedGoodwillBundle | null> {
  const metaPath = `public_goodwill/${GOODWILL_SNAPSHOT_ID}`;
  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'public_goodwill', GOODWILL_SNAPSHOT_ID));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  if (!metaSnap.exists()) return null;

  const d = metaSnap.data() as Record<string, unknown>;
  const syncVersion = typeof d.syncVersion === 'number' ? d.syncVersion : 1;
  const updatedAtTs = d.updatedAt as Timestamp | undefined;

  const metadata: PublishedGoodwillMetadata = {
    ownerId: String(d.ownerId ?? ''),
    spreadsheetTitle: String(d.spreadsheetTitle ?? ''),
    revenueReportTab: String(d.revenueReportTab ?? 'Revenue Report'),
    aceMappingTab: String(d.aceMappingTab ?? 'ACE or Non ACE'),
    rowCount: Number(d.rowCount ?? 0),
    modelGroupCount: Number(d.modelGroupCount ?? 0),
    chunkCount: Number(d.chunkCount ?? 0),
    minIsoDate: String(d.minIsoDate ?? ''),
    maxIsoDate: String(d.maxIsoDate ?? ''),
    headers: Array.isArray(d.headers) ? d.headers.map(String) : [],
    syncVersion,
    updatedAt: updatedAtTs?.toDate ? updatedAtTs.toDate() : null,
  };

  if (metadata.chunkCount === 0) {
    return { metadata, parsedRevenue: null, modelGroups: [] };
  }

  const chunksPath = `public_goodwill/${GOODWILL_SNAPSHOT_ID}/row_chunks`;
  let chunkDocs;
  try {
    chunkDocs = await getDocs(
      query(
        collection(db, 'public_goodwill', GOODWILL_SNAPSHOT_ID, 'row_chunks'),
        where('syncVersion', '==', syncVersion),
        limit(MAX_GOODWILL_CHUNKS)
      )
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, chunksPath);
  }

  const sortedChunks = chunkDocs.docs
    .map((snap) => snap.data())
    .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

  const entries: GoodwillRevenueEntry[] = [];
  const modelGroups: GoodwillModelGroupEntry[] = [];
  let laborCreditCount = 0;
  let partsCreditCount = 0;

  for (const chunk of sortedChunks) {
    const chunkRows = Array.isArray(chunk.rows) ? (chunk.rows as StoredGoodwillRow[]) : [];
    for (const r of chunkRows) {
      if (r.k === 'g' && r.m && r.grp) {
        modelGroups.push({
          model: String(r.m),
          normalizedModel: String(r.nm ?? ''),
          compactModel: String(r.cm ?? ''),
          group: r.grp,
          rawGroup: String(r.rg ?? ''),
        });
      } else if (r.k === 'r' && r.jc) {
        const source = r.src === 'l' ? 'labor' : 'parts';
        if (source === 'labor') laborCreditCount += 1;
        else partsCreditCount += 1;
        entries.push({
          source,
          rawJobRef: String(r.rj ?? `C_${r.jc}`),
          jobNo: String(r.jc),
          amount: Number(r.amt ?? 0),
          rawDate: String(r.dt ?? ''),
          isoDate: r.iso ? String(r.iso) : null,
        });
      }
    }
  }

  return {
    metadata,
    modelGroups,
    parsedRevenue:
      entries.length > 0
        ? {
            entries,
            minIsoDate: metadata.minIsoDate || null,
            maxIsoDate: metadata.maxIsoDate || null,
            laborCreditCount,
            partsCreditCount,
            skippedWarrantyCount: 0,
            headerStatus: {
              tabName: metadata.revenueReportTab,
              headers: metadata.headers,
              rowCount: entries.length,
              missingColumns: [],
            },
          }
        : null,
  };
}

export async function publishGoodwillSnapshot(params: {
  parsedRevenue: ParsedRevenueReport;
  modelGroups: GoodwillModelGroupEntry[];
  spreadsheetTitle: string;
  aceMappingTab: string;
}): Promise<PublishedGoodwillMetadata> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to sync Sales GoodWill data.');
  }

  const metaRef = doc(db, 'public_goodwill', GOODWILL_SNAPSHOT_ID);
  const metaPath = `public_goodwill/${GOODWILL_SNAPSHOT_ID}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(metaRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  const existsAlready = existingSnap.exists();
  const prevSyncVersion = existsAlready ? Number(existingSnap.data()?.syncVersion ?? 0) : 0;
  const nextSyncVersion = prevSyncVersion + 1;

  const revCompact: StoredGoodwillRow[] = params.parsedRevenue.entries.slice(0, 30000).map((e) => {
    const out: StoredGoodwillRow = {
      k: 'r',
      src: e.source === 'labor' ? 'l' : 'p',
      rj: clampStr(e.rawJobRef, 40),
      jc: clampStr(e.jobNo, 30),
      amt: Number.isFinite(e.amount) ? Math.round(e.amount * 100) / 100 : 0,
    };
    if (e.rawDate) out.dt = clampStr(e.rawDate, 40);
    if (e.isoDate) out.iso = clampStr(e.isoDate, 20);
    return out;
  });

  const grpCompact: StoredGoodwillRow[] = params.modelGroups.slice(0, 5000).map((g) => ({
    k: 'g',
    m: clampStr(g.model, 140),
    nm: clampStr(g.normalizedModel, 140),
    cm: clampStr(g.compactModel, 140),
    grp: g.group,
    rg: clampStr(g.rawGroup, 80),
  }));

  const combined = [...revCompact, ...grpCompact];
  const chunks = chunkArray(combined, GOODWILL_CHUNK_SIZE).slice(0, MAX_GOODWILL_CHUNKS);

  const safeTitle = clampStr(params.spreadsheetTitle, 200);
  const safeRevTab = clampStr(params.parsedRevenue.headerStatus.tabName || 'Revenue Report', 100);
  const safeAceTab = clampStr(params.aceMappingTab || 'ACE or Non ACE', 100);
  const safeMinIso = clampStr(params.parsedRevenue.minIsoDate || '', 20);
  const safeMaxIso = clampStr(params.parsedRevenue.maxIsoDate || '', 20);
  const safeHeaders = params.parsedRevenue.headerStatus.headers
    .slice(0, 40)
    .map((h) => clampStr(h, 100));

  if (!existsAlready) {
    try {
      await setDoc(metaRef, {
        ownerId: user.uid,
        spreadsheetTitle: safeTitle,
        revenueReportTab: safeRevTab,
        aceMappingTab: safeAceTab,
        rowCount: 0,
        modelGroupCount: 0,
        chunkCount: 0,
        minIsoDate: safeMinIso,
        maxIsoDate: safeMaxIso,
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
    const chunkPath = `public_goodwill/${GOODWILL_SNAPSHOT_ID}/row_chunks/${chunkId}`;
    try {
      await setDoc(doc(db, 'public_goodwill', GOODWILL_SNAPSHOT_ID, 'row_chunks', chunkId), {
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
      revenueReportTab: safeRevTab,
      aceMappingTab: safeAceTab,
      rowCount: revCompact.length,
      modelGroupCount: grpCompact.length,
      chunkCount: chunks.length,
      minIsoDate: safeMinIso,
      maxIsoDate: safeMaxIso,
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
    revenueReportTab: safeRevTab,
    aceMappingTab: safeAceTab,
    rowCount: revCompact.length,
    modelGroupCount: grpCompact.length,
    chunkCount: chunks.length,
    minIsoDate: safeMinIso,
    maxIsoDate: safeMaxIso,
    headers: safeHeaders,
    syncVersion: nextSyncVersion,
    updatedAt: new Date(),
  };
}
