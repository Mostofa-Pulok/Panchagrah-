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
import type { CurrentStockEntry, IssueRecord } from '../types';
import {
  normalizeCode,
  normalizeJobCard,
  parseSheetDate,
  resolveModelAndAce,
  type ParsedAceMapping,
  type ParsedIssueReport,
  type ParsedOpenJobCards,
} from '../utils/reportEngine';
import type { ParsedCurrentStock } from '../utils/inventoryEngine';

const PUBLIC_INVENTORY_ID = 'latest';
const STOCK_CHUNK_SIZE = 300;
const INV_ISSUE_CHUNK_SIZE = 300;
const MAX_STOCK_CHUNKS = 100;
const MAX_ISSUE_CHUNKS = 300;

interface StoredStockRow {
  sl?: string;
  c: string;
  ac?: string;
  d?: string;
  mrp?: number;
  pts?: number;
  otc?: number;
  t?: string;
  fl?: string;
  q?: number;
  loc?: string;
  o2?: string;
  g?: string;
  cat?: string;
  m?: string;
  ob?: string;
  ss?: number;
  st?: number;
  kw?: number;
}

interface StoredInventoryIssueRow {
  c: string;
  d?: string;
  g?: string;
  pt?: string;
  it?: string;
  iso: string;
  q: number;
  a?: number;
  jc?: string;
  m?: string;
}

export interface PublishedInventoryMetadata {
  ownerId: string;
  spreadsheetId: string;
  spreadsheetInput: string;
  spreadsheetTitle: string;
  issueReportTab: string;
  itemListTab: string;
  openJobCardTab: string;
  aceMappingTab: string;
  currentStockTab: string;
  stockUpdatedAt: string;
  warehouseUpdatedAt: string;
  stockCount: number;
  issueRowCount: number;
  rawIssuesRowCount: number;
  stockChunkCount: number;
  issueChunkCount: number;
  minIsoDate: string;
  maxIsoDate: string;
  syncVersion: number;
  stockHeaders: string[];
  issueHeaders: string[];
  updatedAt: Date | null;
}

export interface PublishedInventoryBundle {
  metadata: PublishedInventoryMetadata;
  parsedCurrentStock: ParsedCurrentStock | null;
  parsedIssues: ParsedIssueReport | null;
}

function clampStr(val: string, maxLen: number): string {
  return (val || '').trim().slice(0, maxLen);
}

function clampIsoDate(val: string): string {
  const s = (val || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function clampSpreadsheetId(val: string): string {
  const s = (val || '').trim().slice(0, 120);
  return /^[a-zA-Z0-9_\-]*$/.test(s) ? s : '';
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function classifyServiceBucket(issueType: string): 'free' | 'chargeable' {
  const lower = issueType.toLowerCase();
  if (lower.includes('free') || lower.includes('warranty')) {
    return 'free';
  }
  return 'chargeable';
}

function readMetadataDoc(d: Record<string, unknown>): PublishedInventoryMetadata {
  const syncVersion = typeof d.syncVersion === 'number' ? d.syncVersion : 1;
  const updatedAtTs = d.updatedAt as Timestamp | undefined;
  return {
    ownerId: String(d.ownerId ?? ''),
    spreadsheetId: String(d.spreadsheetId ?? ''),
    spreadsheetInput: String(d.spreadsheetInput ?? ''),
    spreadsheetTitle: String(d.spreadsheetTitle ?? ''),
    issueReportTab: String(d.issueReportTab ?? ''),
    itemListTab: String(d.itemListTab ?? ''),
    openJobCardTab: String(d.openJobCardTab ?? ''),
    aceMappingTab: String(d.aceMappingTab ?? ''),
    currentStockTab: String(d.currentStockTab ?? ''),
    stockUpdatedAt: String(d.stockUpdatedAt ?? ''),
    warehouseUpdatedAt: String(d.warehouseUpdatedAt ?? ''),
    stockCount: Number(d.stockCount ?? 0),
    issueRowCount: Number(d.issueRowCount ?? 0),
    rawIssuesRowCount: Number(d.rawIssuesRowCount ?? 0),
    stockChunkCount: Number(d.stockChunkCount ?? 0),
    issueChunkCount: Number(d.issueChunkCount ?? 0),
    minIsoDate: String(d.minIsoDate ?? ''),
    maxIsoDate: String(d.maxIsoDate ?? ''),
    syncVersion,
    stockHeaders: Array.isArray(d.stockHeaders) ? d.stockHeaders.map(String) : [],
    issueHeaders: Array.isArray(d.issueHeaders) ? d.issueHeaders.map(String) : [],
    updatedAt: updatedAtTs?.toDate ? updatedAtTs.toDate() : null,
  };
}

export async function loadPublishedInventory(): Promise<PublishedInventoryBundle | null> {
  const metaPath = `public_inventory/${PUBLIC_INVENTORY_ID}`;
  let metaSnap;
  try {
    metaSnap = await getDoc(doc(db, 'public_inventory', PUBLIC_INVENTORY_ID));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  if (!metaSnap.exists()) {
    return null;
  }

  const metadata = readMetadataDoc(metaSnap.data() as Record<string, unknown>);
  const syncVersion = metadata.syncVersion;

  if (metadata.stockChunkCount === 0 && metadata.issueChunkCount === 0) {
    return {
      metadata,
      parsedCurrentStock: null,
      parsedIssues: null,
    };
  }

  const stockChunksPath = `public_inventory/${PUBLIC_INVENTORY_ID}/stock_chunks`;
  const issueChunksPath = `public_inventory/${PUBLIC_INVENTORY_ID}/issue_chunks`;

  let stockChunkDocs;
  let issueChunkDocs;
  try {
    [stockChunkDocs, issueChunkDocs] = await Promise.all([
      metadata.stockChunkCount > 0
        ? getDocs(
            query(
              collection(db, 'public_inventory', PUBLIC_INVENTORY_ID, 'stock_chunks'),
              where('syncVersion', '==', syncVersion),
              limit(MAX_STOCK_CHUNKS)
            )
          )
        : Promise.resolve(null),
      metadata.issueChunkCount > 0
        ? getDocs(
            query(
              collection(db, 'public_inventory', PUBLIC_INVENTORY_ID, 'issue_chunks'),
              where('syncVersion', '==', syncVersion),
              limit(MAX_ISSUE_CHUNKS)
            )
          )
        : Promise.resolve(null),
    ]);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `${stockChunksPath} | ${issueChunksPath}`);
  }

  // Reconstruct Current Stock
  let parsedCurrentStock: ParsedCurrentStock | null = null;
  const stockDescByCode = new Map<string, string>();
  if (stockChunkDocs) {
    const sortedStockChunks = stockChunkDocs.docs
      .map((snap) => snap.data())
      .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

    const entries: CurrentStockEntry[] = [];
    const byCode = new Map<string, CurrentStockEntry>();

    for (const chunk of sortedStockChunks) {
      const rows = Array.isArray(chunk.rows) ? (chunk.rows as StoredStockRow[]) : [];
      for (const r of rows) {
        const itemCode = String(r.c ?? '');
        const normalizedCode = normalizeCode(itemCode);
        const spdStock = Number(r.ss ?? 0) || 0;
        const spdTr = Number(r.st ?? 0) || 0;
        const kpWh = Number(r.kw ?? 0) || 0;
        const description = String(r.d ?? '');
        const entry: CurrentStockEntry = {
          sl: String(r.sl ?? ''),
          itemCode,
          normalizedCode,
          alternatorItemCode: String(r.ac ?? ''),
          description,
          mrp: Number(r.mrp ?? 0) || 0,
          ptsOfferPrice: Number(r.pts ?? 0) || 0,
          otcOfferPrice: Number(r.otc ?? 0) || 0,
          type: String(r.t ?? ''),
          fastLocal: String(r.fl ?? ''),
          qty: Number(r.q ?? 0) || 0,
          location: String(r.loc ?? ''),
          o2: String(r.o2 ?? ''),
          group: String(r.g ?? ''),
          cat: String(r.cat ?? ''),
          model: String(r.m ?? ''),
          ob: String(r.ob ?? ''),
          spdStock,
          spdTr,
          kpWh,
          totalWarehouseStock: spdStock + spdTr + kpWh,
        };
        entries.push(entry);
        if (normalizedCode) {
          byCode.set(normalizedCode, entry);
          if (description) stockDescByCode.set(normalizedCode, description);
        }
      }
    }

    if (entries.length > 0) {
      parsedCurrentStock = {
        entries,
        byCode,
        stockUpdatedAt: metadata.stockUpdatedAt,
        warehouseUpdatedAt: metadata.warehouseUpdatedAt,
        headerStatus: {
          tabName: metadata.currentStockTab || 'Current Stock',
          headers: metadata.stockHeaders,
          rowCount: entries.length,
          missingColumns: [],
        },
      };
    }
  }

  // Reconstruct Issue Report rows for Inventory analytics
  let parsedIssues: ParsedIssueReport | null = null;
  if (issueChunkDocs) {
    const sortedIssueChunks = issueChunkDocs.docs
      .map((snap) => snap.data())
      .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

    const rawRows: Omit<
      IssueRecord,
      'effectiveQty' | 'packSizeApplied' | 'catalogMatch' | 'canonicalName'
    >[] = [];

    let idx = 0;
    for (const chunk of sortedIssueChunks) {
      const rows = Array.isArray(chunk.rows) ? (chunk.rows as StoredInventoryIssueRow[]) : [];
      for (const r of rows) {
        idx += 1;
        const itemCode = String(r.c ?? '');
        const normalizedCode = normalizeCode(itemCode);
        const isoDate = clampIsoDate(String(r.iso ?? '')) || null;
        const issueType = String(r.it ?? '');
        const jobCardNo = String(r.jc ?? '');
        rawRows.push({
          id: `inv_${idx}`,
          sl: String(idx),
          purchaseType: String(r.pt ?? ''),
          itemCode,
          normalizedCode,
          description: String(r.d ?? stockDescByCode.get(normalizedCode) ?? ''),
          additionalDescription: '',
          group: String(r.g ?? ''),
          jobCardNo,
          normalizedJobCard: normalizeJobCard(jobCardNo),
          rawIssueDate: isoDate ?? '',
          issueDate: isoDate ? parseSheetDate(isoDate) : null,
          isoDate,
          issueType,
          serviceBucket: classifyServiceBucket(issueType),
          rawQty: Number(r.q ?? 0) || 0,
          unitPrice: 0,
          amount: Number(r.a ?? 0) || 0,
          model: String(r.m ?? ''),
          rawAceStatus: '',
          aceCategory: null,
        });
      }
    }

    parsedIssues = {
      rawRows,
      headerStatus: {
        tabName: metadata.issueReportTab || 'Issue Report',
        headers: metadata.issueHeaders,
        rowCount: metadata.rawIssuesRowCount || rawRows.length,
        missingColumns: [],
      },
    };
  }

  return {
    metadata,
    parsedCurrentStock,
    parsedIssues,
  };
}

export async function saveDefaultSheetConfig(params: {
  spreadsheetId: string;
  spreadsheetInput: string;
  spreadsheetTitle: string;
  issueReportTab: string;
  itemListTab: string;
  openJobCardTab: string;
  aceMappingTab: string;
  currentStockTab: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;

  const safeId = clampSpreadsheetId(params.spreadsheetId);
  if (!safeId) return;

  const metaRef = doc(db, 'public_inventory', PUBLIC_INVENTORY_ID);
  const metaPath = `public_inventory/${PUBLIC_INVENTORY_ID}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(metaRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  const sharedFields = {
    spreadsheetId: safeId,
    spreadsheetInput: clampStr(params.spreadsheetInput || safeId, 300),
    spreadsheetTitle: clampStr(params.spreadsheetTitle, 200),
    issueReportTab: clampStr(params.issueReportTab, 100),
    itemListTab: clampStr(params.itemListTab, 100),
    openJobCardTab: clampStr(params.openJobCardTab, 100),
    aceMappingTab: clampStr(params.aceMappingTab, 100),
    currentStockTab: clampStr(params.currentStockTab, 100),
    updatedAt: serverTimestamp(),
  };

  if (existingSnap.exists()) {
    try {
      await updateDoc(metaRef, sharedFields);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, metaPath);
    }
  } else {
    try {
      await setDoc(metaRef, {
        ownerId: user.uid,
        ...sharedFields,
        stockUpdatedAt: '',
        warehouseUpdatedAt: '',
        stockCount: 0,
        issueRowCount: 0,
        rawIssuesRowCount: 0,
        stockChunkCount: 0,
        issueChunkCount: 0,
        minIsoDate: '',
        maxIsoDate: '',
        syncVersion: 1,
        stockHeaders: [],
        issueHeaders: [],
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, metaPath);
    }
  }
}

export async function publishInventorySnapshot(params: {
  parsedCurrentStock: ParsedCurrentStock | null;
  parsedIssues: ParsedIssueReport | null;
  parsedOpenJobCards?: ParsedOpenJobCards | null;
  parsedAceMapping?: ParsedAceMapping | null;
  spreadsheetId: string;
  spreadsheetInput: string;
  spreadsheetTitle: string;
  issueReportTab: string;
  itemListTab: string;
  openJobCardTab: string;
  aceMappingTab: string;
  currentStockTab: string;
}): Promise<PublishedInventoryMetadata> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin sign-in is required to publish the inventory snapshot.');
  }

  const metaRef = doc(db, 'public_inventory', PUBLIC_INVENTORY_ID);
  const metaPath = `public_inventory/${PUBLIC_INVENTORY_ID}`;

  let existingSnap;
  try {
    existingSnap = await getDoc(metaRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }

  const existsAlready = existingSnap.exists();
  const prevSyncVersion = existsAlready ? Number(existingSnap.data()?.syncVersion ?? 0) : 0;
  const nextSyncVersion = prevSyncVersion + 1;

  // Compact Current Stock entries (keep all 19-column fields needed by Inventory)
  const stockEntries = (params.parsedCurrentStock?.entries ?? []).slice(0, 30000);
  const stockHasDesc = new Set<string>();
  const compactStock: StoredStockRow[] = stockEntries.map((e) => {
    if (e.normalizedCode && e.description) {
      stockHasDesc.add(e.normalizedCode);
    }
    const row: StoredStockRow = {
      c: clampStr(e.itemCode, 60),
    };
    if (e.sl) row.sl = clampStr(e.sl, 20);
    if (e.alternatorItemCode) row.ac = clampStr(e.alternatorItemCode, 60);
    if (e.description) row.d = clampStr(e.description, 120);
    if (e.mrp) row.mrp = Number.isFinite(e.mrp) ? e.mrp : 0;
    if (e.ptsOfferPrice) row.pts = Number.isFinite(e.ptsOfferPrice) ? e.ptsOfferPrice : 0;
    if (e.otcOfferPrice) row.otc = Number.isFinite(e.otcOfferPrice) ? e.otcOfferPrice : 0;
    if (e.type) row.t = clampStr(e.type, 40);
    if (e.fastLocal) row.fl = clampStr(e.fastLocal, 20);
    if (e.qty) row.q = Number.isFinite(e.qty) ? e.qty : 0;
    if (e.location) row.loc = clampStr(e.location, 40);
    if (e.o2) row.o2 = clampStr(e.o2, 40);
    if (e.group) row.g = clampStr(e.group, 50);
    if (e.cat) row.cat = clampStr(e.cat, 40);
    if (e.model) row.m = clampStr(e.model, 60);
    if (e.ob) row.ob = clampStr(e.ob, 40);
    if (e.spdStock) row.ss = Number.isFinite(e.spdStock) ? e.spdStock : 0;
    if (e.spdTr) row.st = Number.isFinite(e.spdTr) ? e.spdTr : 0;
    if (e.kpWh) row.kw = Number.isFinite(e.kpWh) ? e.kpWh : 0;
    return row;
  });

  // Compact Issue Report rows (NO customer names, phone, engine/chassis, or reg numbers)
  let minIsoDate = '';
  let maxIsoDate = '';
  const rawIssueRows = params.parsedIssues?.rawRows ?? [];
  const compactIssues: StoredInventoryIssueRow[] = [];
  const maxIssues = Math.min(rawIssueRows.length, MAX_ISSUE_CHUNKS * INV_ISSUE_CHUNK_SIZE);

  for (let i = 0; i < rawIssueRows.length && compactIssues.length < maxIssues; i++) {
    const r = rawIssueRows[i];
    if (!r.normalizedCode || !r.isoDate) continue;
    const iso = clampIsoDate(r.isoDate);
    if (!iso) continue;
    if (!minIsoDate || iso < minIsoDate) minIsoDate = iso;
    if (!maxIsoDate || iso > maxIsoDate) maxIsoDate = iso;

    const row: StoredInventoryIssueRow = {
      c: clampStr(r.itemCode, 60),
      iso,
      q: Number.isFinite(r.rawQty) ? r.rawQty : 0,
    };
    if (r.description && !stockHasDesc.has(r.normalizedCode)) {
      row.d = clampStr(r.description, 100);
    }
    if (r.group) row.g = clampStr(r.group, 40);
    if (r.purchaseType) row.pt = clampStr(r.purchaseType, 30);
    if (r.issueType) row.it = clampStr(r.issueType, 40);
    if (r.amount && Number.isFinite(r.amount)) row.a = r.amount;
    if (r.jobCardNo) row.jc = clampStr(r.jobCardNo, 40);
    if (r.model) {
      row.m = clampStr(r.model, 50);
    } else if (params.parsedOpenJobCards && r.normalizedJobCard) {
      const resolved = resolveModelAndAce(r, params.parsedOpenJobCards, params.parsedAceMapping);
      if (resolved.model) row.m = clampStr(resolved.model, 50);
    }
    compactIssues.push(row);
  }

  const stockChunks = chunkArray(compactStock, STOCK_CHUNK_SIZE).slice(0, MAX_STOCK_CHUNKS);
  const issueChunks = chunkArray(compactIssues, INV_ISSUE_CHUNK_SIZE).slice(0, MAX_ISSUE_CHUNKS);

  const safeSpreadsheetId = clampSpreadsheetId(params.spreadsheetId);
  const safeSpreadsheetInput = clampStr(params.spreadsheetInput || safeSpreadsheetId, 300);
  const safeTitle = clampStr(params.spreadsheetTitle, 200);
  const safeIssueTab = clampStr(params.issueReportTab, 100);
  const safeItemTab = clampStr(params.itemListTab, 100);
  const safeOpenJcTab = clampStr(params.openJobCardTab, 100);
  const safeAceTab = clampStr(params.aceMappingTab, 100);
  const safeStockTab = clampStr(params.currentStockTab, 100);
  const safeStockUpdatedAt = clampStr(params.parsedCurrentStock?.stockUpdatedAt ?? '', 100);
  const safeWhUpdatedAt = clampStr(params.parsedCurrentStock?.warehouseUpdatedAt ?? '', 100);
  const safeStockHeaders = (params.parsedCurrentStock?.headerStatus.headers ?? [])
    .slice(0, 40)
    .map((h) => clampStr(h, 100));
  const safeIssueHeaders = (params.parsedIssues?.headerStatus.headers ?? [])
    .slice(0, 40)
    .map((h) => clampStr(h, 100));

  if (!existsAlready) {
    try {
      await setDoc(metaRef, {
        ownerId: user.uid,
        spreadsheetId: safeSpreadsheetId,
        spreadsheetInput: safeSpreadsheetInput,
        spreadsheetTitle: safeTitle,
        issueReportTab: safeIssueTab,
        itemListTab: safeItemTab,
        openJobCardTab: safeOpenJcTab,
        aceMappingTab: safeAceTab,
        currentStockTab: safeStockTab,
        stockUpdatedAt: safeStockUpdatedAt,
        warehouseUpdatedAt: safeWhUpdatedAt,
        stockCount: 0,
        issueRowCount: 0,
        rawIssuesRowCount: Math.min(rawIssueRows.length, 200000),
        stockChunkCount: 0,
        issueChunkCount: 0,
        minIsoDate: clampIsoDate(minIsoDate),
        maxIsoDate: clampIsoDate(maxIsoDate),
        syncVersion: nextSyncVersion,
        stockHeaders: safeStockHeaders,
        issueHeaders: safeIssueHeaders,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, metaPath);
    }
  }

  for (let i = 0; i < stockChunks.length; i++) {
    const chunkId = `chunk_${i}`;
    const chunkPath = `public_inventory/${PUBLIC_INVENTORY_ID}/stock_chunks/${chunkId}`;
    try {
      await setDoc(doc(db, 'public_inventory', PUBLIC_INVENTORY_ID, 'stock_chunks', chunkId), {
        ownerId: user.uid,
        chunkIndex: i,
        syncVersion: nextSyncVersion,
        rows: stockChunks[i],
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }

  for (let i = 0; i < issueChunks.length; i++) {
    const chunkId = `chunk_${i}`;
    const chunkPath = `public_inventory/${PUBLIC_INVENTORY_ID}/issue_chunks/${chunkId}`;
    try {
      await setDoc(doc(db, 'public_inventory', PUBLIC_INVENTORY_ID, 'issue_chunks', chunkId), {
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

  try {
    await updateDoc(metaRef, {
      spreadsheetId: safeSpreadsheetId,
      spreadsheetInput: safeSpreadsheetInput,
      spreadsheetTitle: safeTitle,
      issueReportTab: safeIssueTab,
      itemListTab: safeItemTab,
      openJobCardTab: safeOpenJcTab,
      aceMappingTab: safeAceTab,
      currentStockTab: safeStockTab,
      stockUpdatedAt: safeStockUpdatedAt,
      warehouseUpdatedAt: safeWhUpdatedAt,
      stockCount: compactStock.length,
      issueRowCount: compactIssues.length,
      rawIssuesRowCount: Math.min(rawIssueRows.length, 200000),
      stockChunkCount: stockChunks.length,
      issueChunkCount: issueChunks.length,
      minIsoDate: clampIsoDate(minIsoDate),
      maxIsoDate: clampIsoDate(maxIsoDate),
      syncVersion: nextSyncVersion,
      stockHeaders: safeStockHeaders,
      issueHeaders: safeIssueHeaders,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, metaPath);
  }

  return {
    ownerId: user.uid,
    spreadsheetId: safeSpreadsheetId,
    spreadsheetInput: safeSpreadsheetInput,
    spreadsheetTitle: safeTitle,
    issueReportTab: safeIssueTab,
    itemListTab: safeItemTab,
    openJobCardTab: safeOpenJcTab,
    aceMappingTab: safeAceTab,
    currentStockTab: safeStockTab,
    stockUpdatedAt: safeStockUpdatedAt,
    warehouseUpdatedAt: safeWhUpdatedAt,
    stockCount: compactStock.length,
    issueRowCount: compactIssues.length,
    rawIssuesRowCount: Math.min(rawIssueRows.length, 200000),
    stockChunkCount: stockChunks.length,
    issueChunkCount: issueChunks.length,
    minIsoDate: clampIsoDate(minIsoDate),
    maxIsoDate: clampIsoDate(maxIsoDate),
    syncVersion: nextSyncVersion,
    stockHeaders: safeStockHeaders,
    issueHeaders: safeIssueHeaders,
    updatedAt: new Date(),
  };
}
