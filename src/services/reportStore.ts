import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { app, auth } from './auth';
import type {
  DeclarationNotes,
  IssueRecord,
  ItemCatalogEntry,
} from '../types';
import {
  ENGINE_OIL_PACK_SIZE_MAP,
  mapCanonicalItemName,
  normalizeCode,
  normalizeJobCard,
  parseSheetDate,
  resolveModelAndAce,
  type ParsedAceMapping,
  type ParsedIssueReport,
  type ParsedItemList,
  type ParsedOpenJobCards,
} from '../utils/reportEngine';

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export const PRIMARY_ADMIN_EMAIL = 'mostofarenew@gmail.com';
const PUBLIC_REPORT_ID = 'latest';
const ISSUE_CHUNK_SIZE = 300;
const ITEM_CHUNK_SIZE = 350;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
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
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function checkIsAdminUser(
  uid: string,
  email: string | null | undefined,
  emailVerified: boolean
): Promise<boolean> {
  if (!emailVerified) return false;
  if (email && email.toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

interface StoredIssueRow {
  id: string;
  sl: string;
  code: string;
  desc: string;
  jc: string;
  dt: string;
  iso: string;
  it: string;
  bkt: 'free' | 'chargeable';
  qty: number;
  amt: number;
  mdl: string;
  ace: string;
}

interface StoredItemRow {
  sl: string;
  code: string;
  desc: string;
  name: string;
  ps: number;
  rps: string;
  unit: string;
}

export interface PublishedReportMetadata {
  ownerId: string;
  workshopName: string;
  spreadsheetTitle: string;
  issueReportTab: string;
  itemListTab: string;
  defaultStartDate: string;
  defaultEndDate: string;
  multiplyOilByPackSize: boolean;
  totalIssuesCount: number;
  rawIssuesRowCount: number;
  totalItemsCount: number;
  issueChunkCount: number;
  itemChunkCount: number;
  minIsoDate: string;
  maxIsoDate: string;
  syncVersion: number;
  issueHeaders: string[];
  itemHeaders: string[];
  declarationNotes: Record<string, DeclarationNotes>;
  updatedAt: Date | null;
}

export interface PublishedReportBundle {
  metadata: PublishedReportMetadata;
  parsedIssues: ParsedIssueReport;
  parsedItems: ParsedItemList;
}

function clampStr(val: string, maxLen: number): string {
  return (val || '').trim().slice(0, maxLen);
}

function clampIsoDate(val: string): string {
  const s = (val || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function sanitizeNotesMap(
  notes: Record<string, DeclarationNotes>
): Record<string, DeclarationNotes> {
  const allowedKeys = [
    'engine_oil_ace',
    'engine_oil_non_ace',
    'air_filter_primary',
    'air_filter_secondary',
    'fuel_filter',
    'oil_filter',
  ];
  const out: Record<string, DeclarationNotes> = {};
  for (const key of allowedKeys) {
    const entry = notes[key];
    if (entry && (entry.declared || entry.remarks)) {
      out[key] = {
        declared: clampStr(entry.declared ?? '', 60),
        remarks: clampStr(entry.remarks ?? '', 200),
      };
    }
  }
  return out;
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function loadPublishedReport(): Promise<PublishedReportBundle | null> {
  const metaPath = `public_reports/${PUBLIC_REPORT_ID}`;
  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'public_reports', PUBLIC_REPORT_ID));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  if (!metaSnap.exists()) {
    return null;
  }

  const d = metaSnap.data();
  const syncVersion = typeof d.syncVersion === 'number' ? d.syncVersion : 1;
  const updatedAtTs = d.updatedAt as Timestamp | undefined;

  const metadata: PublishedReportMetadata = {
    ownerId: String(d.ownerId ?? ''),
    workshopName: String(d.workshopName ?? 'PTS Panchagrah'),
    spreadsheetTitle: String(d.spreadsheetTitle ?? ''),
    issueReportTab: String(d.issueReportTab ?? 'Issue Report'),
    itemListTab: String(d.itemListTab ?? 'Item List'),
    defaultStartDate: String(d.defaultStartDate ?? '2026-09-16'),
    defaultEndDate: String(d.defaultEndDate ?? '2026-11-19'),
    multiplyOilByPackSize: Boolean(d.multiplyOilByPackSize ?? true),
    totalIssuesCount: Number(d.totalIssuesCount ?? 0),
    rawIssuesRowCount: Number(d.rawIssuesRowCount ?? 0),
    totalItemsCount: Number(d.totalItemsCount ?? 0),
    issueChunkCount: Number(d.issueChunkCount ?? 0),
    itemChunkCount: Number(d.itemChunkCount ?? 0),
    minIsoDate: String(d.minIsoDate ?? ''),
    maxIsoDate: String(d.maxIsoDate ?? ''),
    syncVersion,
    issueHeaders: Array.isArray(d.issueHeaders) ? d.issueHeaders.map(String) : [],
    itemHeaders: Array.isArray(d.itemHeaders) ? d.itemHeaders.map(String) : [],
    declarationNotes: (d.declarationNotes as Record<string, DeclarationNotes>) ?? {},
    updatedAt: updatedAtTs?.toDate ? updatedAtTs.toDate() : null,
  };

  const issueChunksPath = `public_reports/${PUBLIC_REPORT_ID}/issue_chunks`;
  const itemChunksPath = `public_reports/${PUBLIC_REPORT_ID}/item_chunks`;

  let issueChunkDocs;
  let itemChunkDocs;
  try {
    [issueChunkDocs, itemChunkDocs] = await Promise.all([
      getDocs(
        query(
          collection(db, 'public_reports', PUBLIC_REPORT_ID, 'issue_chunks'),
          where('syncVersion', '==', syncVersion),
          limit(100)
        )
      ),
      getDocs(
        query(
          collection(db, 'public_reports', PUBLIC_REPORT_ID, 'item_chunks'),
          where('syncVersion', '==', syncVersion),
          limit(50)
        )
      ),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${issueChunksPath} | ${itemChunksPath}`);
  }

  // Reconstruct Item List
  const sortedItemChunks = itemChunkDocs.docs
    .map((snap) => snap.data())
    .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

  const entries: ItemCatalogEntry[] = [];
  const lookupByCode = new Map<string, ItemCatalogEntry>();

  for (const chunk of sortedItemChunks) {
    const rows = Array.isArray(chunk.rows) ? (chunk.rows as StoredItemRow[]) : [];
    for (const r of rows) {
      const normalizedCode = normalizeCode(String(r.code ?? ''));
      const fixedOilLtr = normalizedCode ? ENGINE_OIL_PACK_SIZE_MAP[normalizedCode] : undefined;
      const rawName = String(r.name ?? '');
      const mappedName = mapCanonicalItemName(rawName);
      const entry: ItemCatalogEntry = {
        sl: String(r.sl ?? ''),
        itemCode: String(r.code ?? ''),
        normalizedCode,
        description: String(r.desc ?? ''),
        rawItemName: rawName,
        canonicalName: mappedName ?? (fixedOilLtr !== undefined ? 'Engine Oil' : null),
        packSize: fixedOilLtr !== undefined ? fixedOilLtr : Number(r.ps ?? 1) || 1,
        rawPackSize: String(r.rps ?? ''),
        unit: String(r.unit ?? ''),
      };
      entries.push(entry);
      if (normalizedCode) {
        lookupByCode.set(normalizedCode, entry);
      }
    }
  }

  // Reconstruct Issue Report
  const sortedIssueChunks = issueChunkDocs.docs
    .map((snap) => snap.data())
    .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

  const rawRows: Omit<
    IssueRecord,
    'effectiveQty' | 'packSizeApplied' | 'catalogMatch' | 'canonicalName'
  >[] = [];

  for (const chunk of sortedIssueChunks) {
    const rows = Array.isArray(chunk.rows) ? (chunk.rows as StoredIssueRow[]) : [];
    for (const r of rows) {
      const isoDate = clampIsoDate(String(r.iso ?? '')) || null;
      const aceStr = String(r.ace ?? '');
      rawRows.push({
        id: String(r.id ?? ''),
        sl: String(r.sl ?? ''),
        purchaseType: '',
        itemCode: String(r.code ?? ''),
        normalizedCode: normalizeCode(String(r.code ?? '')),
        description: String(r.desc ?? ''),
        additionalDescription: '',
        group: '',
        jobCardNo: String(r.jc ?? ''),
        normalizedJobCard: normalizeJobCard(String(r.jc ?? '')),
        rawIssueDate: String(r.dt ?? ''),
        issueDate: isoDate ? parseSheetDate(isoDate) : null,
        isoDate,
        issueType: String(r.it ?? ''),
        serviceBucket: r.bkt === 'free' ? 'free' : 'chargeable',
        rawQty: Number(r.qty ?? 0),
        unitPrice: 0,
        amount: Number(r.amt ?? 0),
        model: String(r.mdl ?? ''),
        rawAceStatus: aceStr,
        aceCategory: aceStr === 'ACE' ? 'ACE' : aceStr === 'Non ACE' ? 'Non ACE' : null,
      });
    }
  }

  return {
    metadata,
    parsedIssues: {
      rawRows,
      headerStatus: {
        tabName: metadata.issueReportTab,
        headers: metadata.issueHeaders,
        rowCount: metadata.rawIssuesRowCount,
        missingColumns: [],
      },
    },
    parsedItems: {
      entries,
      lookupByCode,
      headerStatus: {
        tabName: metadata.itemListTab,
        headers: metadata.itemHeaders,
        rowCount: entries.length,
        missingColumns: [],
      },
    },
  };
}

export async function publishReportSnapshot(params: {
  parsedIssues: ParsedIssueReport;
  parsedItems: ParsedItemList;
  parsedOpenJobCards?: ParsedOpenJobCards | null;
  parsedAceMapping?: ParsedAceMapping | null;
  workshopName: string;
  spreadsheetTitle: string;
  defaultStartDate: string;
  defaultEndDate: string;
  multiplyOilByPackSize: boolean;
  declarationNotes: Record<string, DeclarationNotes>;
}): Promise<PublishedReportMetadata> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to publish the report.');
  }

  const metaRef = doc(db, 'public_reports', PUBLIC_REPORT_ID);
  const metaPath = `public_reports/${PUBLIC_REPORT_ID}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(metaRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  const existsAlready = existingSnap.exists();
  const prevSyncVersion = existsAlready ? Number(existingSnap.data()?.syncVersion ?? 0) : 0;
  const nextSyncVersion = prevSyncVersion + 1;

  // Store ONLY tracked rows (Engine Oil + 4 Filters) to stay compact & fast
  let minIsoDate = '';
  let maxIsoDate = '';
  const compactIssues: StoredIssueRow[] = [];

  for (const r of params.parsedIssues.rawRows) {
    if (r.isoDate) {
      if (!minIsoDate || r.isoDate < minIsoDate) minIsoDate = r.isoDate;
      if (!maxIsoDate || r.isoDate > maxIsoDate) maxIsoDate = r.isoDate;
    }
    const catalogMatch = params.parsedItems.lookupByCode.get(r.normalizedCode);
    const fixedOil = r.normalizedCode ? ENGINE_OIL_PACK_SIZE_MAP[r.normalizedCode] : undefined;
    if (!catalogMatch?.canonicalName && fixedOil === undefined) {
      continue;
    }
    const resolved = resolveModelAndAce(r, params.parsedOpenJobCards, params.parsedAceMapping);
    compactIssues.push({
      id: clampStr(r.id, 80),
      sl: clampStr(r.sl, 20),
      code: clampStr(r.itemCode, 60),
      desc: clampStr(r.description, 120),
      jc: clampStr(r.jobCardNo, 60),
      dt: clampStr(r.rawIssueDate, 30),
      iso: clampIsoDate(r.isoDate ?? ''),
      it: clampStr(r.issueType, 60),
      bkt: r.serviceBucket,
      qty: Number.isFinite(r.rawQty) ? r.rawQty : 0,
      amt: Number.isFinite(r.amount) ? r.amount : 0,
      mdl: clampStr(resolved.model, 60),
      ace: resolved.aceCategory ?? '',
    });
  }

  // Keep tracked catalog items first (cap well inside rule limits)
  const trackedItems = params.parsedItems.entries.filter((e) => e.canonicalName !== null);
  const compactItems: StoredItemRow[] = trackedItems.slice(0, 5000).map((e) => ({
    sl: clampStr(e.sl, 20),
    code: clampStr(e.itemCode, 60),
    desc: clampStr(e.description, 120),
    name: clampStr(e.rawItemName, 80),
    ps: Number.isFinite(e.packSize) ? e.packSize : 1,
    rps: clampStr(e.rawPackSize, 30),
    unit: clampStr(e.unit, 20),
  }));

  const issueChunks = chunkArray(compactIssues, ISSUE_CHUNK_SIZE);
  const itemChunks = chunkArray(compactItems, ITEM_CHUNK_SIZE);

  const safeIssueHeaders = params.parsedIssues.headerStatus.headers
    .slice(0, 40)
    .map((h) => clampStr(h, 100));
  const safeItemHeaders = params.parsedItems.headerStatus.headers
    .slice(0, 40)
    .map((h) => clampStr(h, 100));
  const safeNotes = sanitizeNotesMap(params.declarationNotes);
  const safeWorkshop = clampStr(params.workshopName || 'PTS Panchagrah', 120);
  const safeTitle = clampStr(params.spreadsheetTitle, 200);
  const safeIssueTab = clampStr(params.parsedIssues.headerStatus.tabName, 100);
  const safeItemTab = clampStr(params.parsedItems.headerStatus.tabName, 100);
  const safeStartDate = clampIsoDate(params.defaultStartDate);
  const safeEndDate = clampIsoDate(params.defaultEndDate);

  // If first publish, create parent metadata doc first so chunk rule exists() passes
  if (!existsAlready) {
    try {
      await setDoc(metaRef, {
        ownerId: user.uid,
        workshopName: safeWorkshop,
        spreadsheetTitle: safeTitle,
        issueReportTab: safeIssueTab,
        itemListTab: safeItemTab,
        defaultStartDate: safeStartDate,
        defaultEndDate: safeEndDate,
        multiplyOilByPackSize: Boolean(params.multiplyOilByPackSize),
        totalIssuesCount: 0,
        rawIssuesRowCount: params.parsedIssues.rawRows.length,
        totalItemsCount: 0,
        issueChunkCount: 0,
        itemChunkCount: 0,
        minIsoDate: clampIsoDate(minIsoDate),
        maxIsoDate: clampIsoDate(maxIsoDate),
        syncVersion: nextSyncVersion,
        issueHeaders: safeIssueHeaders,
        itemHeaders: safeItemHeaders,
        declarationNotes: safeNotes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, metaPath);
    }
  }

  // Write issue chunks for nextSyncVersion (viewers won't read them until parent bumps syncVersion)
  for (let i = 0; i < issueChunks.length; i++) {
    const chunkId = `chunk_${i}`;
    const chunkPath = `public_reports/${PUBLIC_REPORT_ID}/issue_chunks/${chunkId}`;
    try {
      await setDoc(doc(db, 'public_reports', PUBLIC_REPORT_ID, 'issue_chunks', chunkId), {
        ownerId: user.uid,
        chunkIndex: i,
        syncVersion: nextSyncVersion,
        rows: issueChunks[i],
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }

  // Write item chunks for nextSyncVersion
  for (let i = 0; i < itemChunks.length; i++) {
    const chunkId = `chunk_${i}`;
    const chunkPath = `public_reports/${PUBLIC_REPORT_ID}/item_chunks/${chunkId}`;
    try {
      await setDoc(doc(db, 'public_reports', PUBLIC_REPORT_ID, 'item_chunks', chunkId), {
        ownerId: user.uid,
        chunkIndex: i,
        syncVersion: nextSyncVersion,
        rows: itemChunks[i],
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }

  // Atomically publish new syncVersion & counts on parent metadata doc
  try {
    await updateDoc(metaRef, {
      workshopName: safeWorkshop,
      spreadsheetTitle: safeTitle,
      issueReportTab: safeIssueTab,
      itemListTab: safeItemTab,
      defaultStartDate: safeStartDate,
      defaultEndDate: safeEndDate,
      multiplyOilByPackSize: Boolean(params.multiplyOilByPackSize),
      totalIssuesCount: compactIssues.length,
      rawIssuesRowCount: Math.min(params.parsedIssues.rawRows.length, 200000),
      totalItemsCount: compactItems.length,
      issueChunkCount: issueChunks.length,
      itemChunkCount: itemChunks.length,
      minIsoDate: clampIsoDate(minIsoDate),
      maxIsoDate: clampIsoDate(maxIsoDate),
      syncVersion: nextSyncVersion,
      issueHeaders: safeIssueHeaders,
      itemHeaders: safeItemHeaders,
      declarationNotes: safeNotes,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, metaPath);
  }

  return {
    ownerId: user.uid,
    workshopName: safeWorkshop,
    spreadsheetTitle: safeTitle,
    issueReportTab: safeIssueTab,
    itemListTab: safeItemTab,
    defaultStartDate: safeStartDate,
    defaultEndDate: safeEndDate,
    multiplyOilByPackSize: Boolean(params.multiplyOilByPackSize),
    totalIssuesCount: compactIssues.length,
    rawIssuesRowCount: params.parsedIssues.rawRows.length,
    totalItemsCount: compactItems.length,
    issueChunkCount: issueChunks.length,
    itemChunkCount: itemChunks.length,
    minIsoDate: clampIsoDate(minIsoDate),
    maxIsoDate: clampIsoDate(maxIsoDate),
    syncVersion: nextSyncVersion,
    issueHeaders: safeIssueHeaders,
    itemHeaders: safeItemHeaders,
    declarationNotes: safeNotes,
    updatedAt: new Date(),
  };
}
