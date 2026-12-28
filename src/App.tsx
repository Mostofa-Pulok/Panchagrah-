import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Calendar,
  Check,
  Copy,
  Globe,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
} from 'lucide-react';
import {
  auth,
  clearAccessToken,
  getAccessToken,
  googleSignIn,
  logout,
} from './services/auth';
import {
  checkIsAdminUser,
  loadPublishedReport,
  publishReportSnapshot,
  testFirestoreConnection,
  type PublishedReportMetadata,
} from './services/reportStore';
import {
  loadPublishedInventory,
  publishInventorySnapshot,
  saveDefaultSheetConfig,
  type PublishedInventoryMetadata,
} from './services/inventoryStore';
import {
  loadPublishedVehicles,
  publishVehicleSnapshot,
  type PublishedVehicleMetadata,
} from './services/vehicleStore';
import {
  deleteServicingModelKit,
  loadLocalServicingDrafts,
  loadSavedServicingKits,
  saveLocalServicingDrafts,
  saveServicingModelKit,
} from './services/servicingStore';
import {
  recordUserLogin,
  subscribeCurrentUserStatus,
} from './services/userStore';
import {
  autoDetectTabsWithHeaders,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  SheetsApiError,
} from './services/sheets';
import type {
  AceCategory,
  AppSettings,
  AutoTabDetectionMap,
  CanonicalItemName,
  DeclarationNotes,
  ServiceBucket,
  SheetMetadata,
} from './types';
import {
  buildDeclarationCsv,
  computeReport,
  formatAmount,
  formatDisplayDate,
  formatQty,
  loadDeclarationNotes,
  loadSettings,
  parseAceMappingTab,
  parseIssueReportTab,
  parseItemListTab,
  parseOpenJobCardTab,
  saveDeclarationNotes,
  saveSettings,
  toIsoDate,
  triggerCsvDownload,
  type ParsedAceMapping,
  type ParsedIssueReport,
  type ParsedItemList,
  type ParsedOpenJobCards,
} from './utils/reportEngine';
import {
  computeInventoryReport,
  loadInventorySettings,
  parseCurrentStockTab,
  saveInventorySettings,
  type ParsedCurrentStock,
} from './utils/inventoryEngine';
import type { InventorySettings } from './types';
import { computeVehicleReport } from './utils/vehicleEngine';
import {
  buildFleetReport,
  parseFleetCustomerTab,
  type ParsedFleetCustomers,
} from './utils/fleetEngine';
import { FloatingChatWidget } from './components/FloatingChatWidget';
import {
  loadPublishedFleet,
  publishFleetSnapshot,
  type PublishedFleetMetadata,
} from './services/fleetStore';
import {
  extractModelGroupMappings,
  parseRevenueReportTab,
  type GoodwillModelGroupEntry,
  type ParsedRevenueReport,
} from './utils/goodwillEngine';
import {
  loadPublishedGoodwill,
  publishGoodwillSnapshot,
  type PublishedGoodwillMetadata,
} from './services/goodwillStore';
import {
  buildServicingDataset,
  type ServicingModelKit,
} from './utils/servicingEngine';
import { SignedOutScreen } from './components/SignedOutScreen';
import { DeclarationTable } from './components/DeclarationTable';
import { BreakdownCharts } from './components/BreakdownCharts';
import { IssueRecordsView } from './components/IssueRecordsView';
import { JobCardsView } from './components/JobCardsView';
import { ItemCatalogView } from './components/ItemCatalogView';
import { SheetSetupPanel } from './components/SheetSetupPanel';
import { InventoryDashboard } from './components/InventoryDashboard';
import { VehicleInfoDashboard } from './components/VehicleInfoDashboard';
import { ServicingDashboard } from './components/ServicingDashboard';
import { SalesGoodwillView } from './components/SalesGoodwillView';
import { UsersPanel } from './components/UsersPanel';

type ActiveTab =
  | 'dashboard'
  | 'salesgoodwill'
  | 'inventory'
  | 'vehicles'
  | 'servicing'
  | 'records'
  | 'jobcards'
  | 'catalog'
  | 'setup'
  | 'users';

const ALL_NAV_ITEMS: {
  id: ActiveTab;
  label: string;
  requiresAuth?: boolean;
  adminOnly?: boolean;
}[] = [
  { id: 'dashboard', label: 'Scrap Count' },
  { id: 'salesgoodwill', label: 'Sales GoodWill' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'vehicles', label: 'Vehicle Info' },
  { id: 'servicing', label: 'Servicing' },
  { id: 'records', label: 'Records' },
  { id: 'jobcards', label: 'Job Cards' },
  { id: 'catalog', label: 'Item Codes' },
  { id: 'setup', label: 'Sheet Setup', requiresAuth: true },
  { id: 'users', label: 'Users', adminOnly: true },
];

export default function App() {
  // Firebase Auth & Admin Role state
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Published public snapshot state (readable by ANY viewer without login)
  const [isLoadingPublic, setIsLoadingPublic] = useState(true);
  const [isLoadingPublicInventory, setIsLoadingPublicInventory] = useState(true);
  const [isLoadingVehicles, setIsLoadingVehicles] = useState(false);
  const [publishedMeta, setPublishedMeta] = useState<PublishedReportMetadata | null>(null);
  const [publishedInventoryMeta, setPublishedInventoryMeta] =
    useState<PublishedInventoryMetadata | null>(null);
  const [publishedVehicleMeta, setPublishedVehicleMeta] =
    useState<PublishedVehicleMetadata | null>(null);
  const [publicError, setPublicError] = useState<string | null>(null);

  // Admin publish & public refresh state
  const [isPublishing, setIsPublishing] = useState(false);
  const [isReloadingPublic, setIsReloadingPublic] = useState(false);
  const [publishNotice, setPublishNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [dataSource, setDataSource] = useState<'none' | 'published' | 'sheet'>('none');
  const [copiedLink, setCopiedLink] = useState(false);

  // Settings & navigation
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');

  // Active dataset (from published Firestore snapshot OR live admin Google Sheet sync)
  const [metadata, setMetadata] = useState<SheetMetadata | null>(null);
  const [autoDetectionMap, setAutoDetectionMap] = useState<AutoTabDetectionMap | null>(null);
  const [parsedIssues, setParsedIssues] = useState<ParsedIssueReport | null>(null);
  const [parsedItems, setParsedItems] = useState<ParsedItemList | null>(null);
  const [parsedOpenJobCards, setParsedOpenJobCards] = useState<ParsedOpenJobCards | null>(null);
  const [publishedVehicleJobCards, setPublishedVehicleJobCards] =
    useState<ParsedOpenJobCards | null>(null);
  const [parsedAceMapping, setParsedAceMapping] = useState<ParsedAceMapping | null>(null);
  const [parsedCurrentStock, setParsedCurrentStock] = useState<ParsedCurrentStock | null>(null);
  const [inventoryIssues, setInventoryIssues] = useState<ParsedIssueReport | null>(null);
  const [inventorySettings, setInventorySettings] = useState<InventorySettings>(() =>
    loadInventorySettings()
  );
  const [isLoadingSheet, setIsLoadingSheet] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const autoRefreshAttemptedRef = useRef(false);

  // Fleet Customer tab state (synced from Google Sheet 'Fleet Customer' tab)
  const [parsedFleet, setParsedFleet] = useState<ParsedFleetCustomers | null>(null);
  const [publishedFleetMeta, setPublishedFleetMeta] =
    useState<PublishedFleetMetadata | null>(null);
  const [isLoadingFleet, setIsLoadingFleet] = useState(false);

  // Sales GoodWill tab state (synced from Google Sheet 'Revenue Report' + 'ACE or Non ACE' Col F)
  const [parsedRevenue, setParsedRevenue] = useState<ParsedRevenueReport | null>(null);
  const [storedGoodwillGroups, setStoredGoodwillGroups] = useState<GoodwillModelGroupEntry[]>([]);
  const [publishedGoodwillMeta, setPublishedGoodwillMeta] =
    useState<PublishedGoodwillMetadata | null>(null);
  const [isLoadingGoodwill, setIsLoadingGoodwill] = useState(false);

  // Servicing tab state (saved cloud kits + local working drafts)
  const [savedServicingKits, setSavedServicingKits] = useState<Record<string, ServicingModelKit>>({});
  const [isLoadingServicingKits, setIsLoadingServicingKits] = useState(false);
  const [localServicingDrafts, setLocalServicingDrafts] = useState<Record<string, ServicingModelKit>>(
    () => loadLocalServicingDrafts()
  );
  const [servicingIncludeCounterSales, setServicingIncludeCounterSales] = useState(false);

  // Drill-down filters for Issue Records tab
  const [recordItemFilter, setRecordItemFilter] = useState<CanonicalItemName | 'ALL'>('ALL');
  const [recordBucketFilter, setRecordBucketFilter] = useState<ServiceBucket | 'ALL'>('ALL');
  const [recordAceFilter, setRecordAceFilter] = useState<AceCategory | 'ALL'>('ALL');

  // Editable manual notes (Admin only writes; public viewers read published notes)
  const [notes, setNotes] = useState<Record<string, DeclarationNotes>>(() =>
    loadDeclarationNotes(settings.spreadsheetId, settings.startDate, settings.endDate)
  );

  // Startup Firestore connection check
  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  // Load latest published snapshots immediately (NO login required!)
  useEffect(() => {
    let active = true;
    const loadScrap = async () => {
      setIsLoadingPublic(true);
      setPublicError(null);
      try {
        const bundle = await loadPublishedReport();
        if (!active) return;
        if (bundle) {
          setPublishedMeta(bundle.metadata);
          // Populate dataset if admin hasn't already loaded a live sheet this session
          setParsedIssues((prev) => prev ?? bundle.parsedIssues);
          setParsedItems((prev) => prev ?? bundle.parsedItems);
          setDataSource((prev) => (prev === 'sheet' ? 'sheet' : 'published'));
          setSettings((prev) => ({
            ...prev,
            workshopName: bundle.metadata.workshopName || prev.workshopName,
            spreadsheetTitle: prev.spreadsheetTitle || bundle.metadata.spreadsheetTitle,
            issueReportTab: prev.issueReportTab || bundle.metadata.issueReportTab,
            itemListTab: prev.itemListTab || bundle.metadata.itemListTab,
            multiplyOilByPackSize: bundle.metadata.multiplyOilByPackSize,
            startDate: bundle.metadata.defaultStartDate || prev.startDate,
            endDate: bundle.metadata.defaultEndDate || prev.endDate,
          }));
          setNotes((prev) =>
            Object.keys(prev).length > 0 ? prev : bundle.metadata.declarationNotes
          );
        }
      } catch (err) {
        if (!active) return;
        setPublicError(
          err instanceof Error ? err.message : 'Unable to load the published report right now.'
        );
      } finally {
        if (active) setIsLoadingPublic(false);
      }
    };

    const loadInv = async () => {
      setIsLoadingPublicInventory(true);
      try {
        const invBundle = await loadPublishedInventory();
        if (!active) return;
        if (invBundle) {
          setPublishedInventoryMeta(invBundle.metadata);
          if (invBundle.parsedCurrentStock) {
            setParsedCurrentStock((prev) => prev ?? invBundle.parsedCurrentStock);
          }
          if (invBundle.parsedIssues) {
            setInventoryIssues((prev) => prev ?? invBundle.parsedIssues);
          }
          // Apply admin's saved default Google Sheet link & tabs when not locally configured
          if (invBundle.metadata.spreadsheetId) {
            setSettings((prev) => {
              const useDefault = !prev.spreadsheetId;
              return {
                ...prev,
                spreadsheetId: useDefault ? invBundle.metadata.spreadsheetId : prev.spreadsheetId,
                spreadsheetInput: useDefault
                  ? invBundle.metadata.spreadsheetInput || invBundle.metadata.spreadsheetId
                  : prev.spreadsheetInput,
                spreadsheetTitle: useDefault
                  ? invBundle.metadata.spreadsheetTitle || prev.spreadsheetTitle
                  : prev.spreadsheetTitle,
                issueReportTab:
                  (useDefault ? invBundle.metadata.issueReportTab : prev.issueReportTab) ||
                  invBundle.metadata.issueReportTab ||
                  prev.issueReportTab,
                itemListTab:
                  (useDefault ? invBundle.metadata.itemListTab : prev.itemListTab) ||
                  invBundle.metadata.itemListTab ||
                  prev.itemListTab,
                openJobCardTab:
                  (useDefault ? invBundle.metadata.openJobCardTab : prev.openJobCardTab) ||
                  invBundle.metadata.openJobCardTab ||
                  prev.openJobCardTab,
                aceMappingTab:
                  (useDefault ? invBundle.metadata.aceMappingTab : prev.aceMappingTab) ||
                  invBundle.metadata.aceMappingTab ||
                  prev.aceMappingTab,
                currentStockTab:
                  (useDefault ? invBundle.metadata.currentStockTab : prev.currentStockTab) ||
                  invBundle.metadata.currentStockTab ||
                  prev.currentStockTab,
              };
            });
          }
          if (invBundle.parsedCurrentStock || invBundle.parsedIssues) {
            setDataSource((prev) => (prev === 'sheet' ? 'sheet' : 'published'));
          }
        }
      } catch {
        // Do not block Scrap Count if Inventory snapshot hasn't been published yet
      } finally {
        if (active) setIsLoadingPublicInventory(false);
      }
    };

    const loadServicing = async () => {
      setIsLoadingServicingKits(true);
      try {
        const kits = await loadSavedServicingKits();
        if (!active) return;
        setSavedServicingKits(kits);
      } catch {
        // Non-blocking: no saved kits yet or rules deploying
      } finally {
        if (active) setIsLoadingServicingKits(false);
      }
    };

    const loadFleet = async () => {
      setIsLoadingFleet(true);
      try {
        const fleetBundle = await loadPublishedFleet();
        if (!active) return;
        if (fleetBundle) {
          setPublishedFleetMeta(fleetBundle.metadata);
          if (fleetBundle.parsedFleet) {
            setParsedFleet((prev) => prev ?? fleetBundle.parsedFleet);
          }
          if (fleetBundle.metadata.fleetCustomerTab) {
            setSettings((prev) =>
              prev.fleetCustomerTab
                ? prev
                : { ...prev, fleetCustomerTab: fleetBundle.metadata.fleetCustomerTab }
            );
          }
        }
      } catch {
        // Non-blocking: Fleet Customer snapshot may not be synced yet
      } finally {
        if (active) setIsLoadingFleet(false);
      }
    };

    const loadGoodwill = async () => {
      setIsLoadingGoodwill(true);
      try {
        const gwBundle = await loadPublishedGoodwill();
        if (!active) return;
        if (gwBundle) {
          setPublishedGoodwillMeta(gwBundle.metadata);
          if (gwBundle.parsedRevenue) {
            setParsedRevenue((prev) => prev ?? gwBundle.parsedRevenue);
          }
          if (gwBundle.modelGroups.length > 0) {
            setStoredGoodwillGroups((prev) => (prev.length > 0 ? prev : gwBundle.modelGroups));
          }
          if (gwBundle.metadata.revenueReportTab) {
            setSettings((prev) =>
              prev.revenueReportTab
                ? prev
                : { ...prev, revenueReportTab: gwBundle.metadata.revenueReportTab }
            );
          }
        }
      } catch {
        // Non-blocking: Sales GoodWill snapshot may not be synced yet
      } finally {
        if (active) setIsLoadingGoodwill(false);
      }
    };

    void loadScrap();
    void loadInv();
    void loadServicing();
    void loadFleet();
    void loadGoodwill();
    return () => {
      active = false;
    };
  }, []);

  // Subscribe to Firebase Auth state & enforce real-time block status
  useEffect(() => {
    let statusUnsub: (() => void) | null = null;
    const unsubscribe = onAuthStateChanged(auth, async (signedInUser) => {
      if (statusUnsub) {
        statusUnsub();
        statusUnsub = null;
      }
      if (signedInUser) {
        setUser(signedInUser);
        const verifiedAdmin = await checkIsAdminUser(
          signedInUser.uid,
          signedInUser.email,
          signedInUser.emailVerified
        );
        setIsAdmin(verifiedAdmin);
        try {
          const status = await recordUserLogin(signedInUser, verifiedAdmin);
          if (status === 'blocked' && !verifiedAdmin) {
            setIsBlocked(true);
            clearAccessToken();
            setToken(null);
          } else {
            setIsBlocked(false);
          }
        } catch {
          // ignore non-blocking user directory error
        }
        if (!verifiedAdmin) {
          statusUnsub = subscribeCurrentUserStatus(signedInUser.uid, (nextStatus) => {
            if (nextStatus === 'blocked') {
              setIsBlocked(true);
              clearAccessToken();
              setToken(null);
            } else {
              setIsBlocked(false);
            }
          });
        }
      } else {
        setUser(null);
        setIsAdmin(false);
        setIsBlocked(false);
        setToken(null);
        clearAccessToken();
      }
      setAuthReady(true);
    });
    return () => {
      if (statusUnsub) statusUnsub();
      unsubscribe();
    };
  }, []);

  // Load Vehicle Info snapshot without requiring login (unless signed in as a blocked user)
  useEffect(() => {
    if (user && isBlocked && !isAdmin) {
      setPublishedVehicleJobCards(null);
      setPublishedVehicleMeta(null);
      setIsLoadingVehicles(false);
      return;
    }
    if (dataSource === 'sheet' && parsedOpenJobCards) {
      return;
    }
    let active = true;
    const loadVehicles = async () => {
      setIsLoadingVehicles(true);
      try {
        const bundle = await loadPublishedVehicles();
        if (!active) return;
        if (bundle) {
          setPublishedVehicleMeta(bundle.metadata);
          setPublishedVehicleJobCards(bundle.parsedOpenJobCards);
        }
      } catch {
        // Non-blocking: snapshot may not be synced yet
      } finally {
        if (active) setIsLoadingVehicles(false);
      }
    };
    void loadVehicles();
    return () => {
      active = false;
    };
  }, [user, isBlocked, isAdmin, dataSource, parsedOpenJobCards]);

  // Redirect away from auth-only / admin-only tabs if not authorized
  useEffect(() => {
    if (!user && (activeTab === 'setup' || activeTab === 'users')) {
      setActiveTab('dashboard');
    } else if (!isAdmin && activeTab === 'users') {
      setActiveTab('dashboard');
    }
  }, [user, isAdmin, activeTab]);

  // Reload local draft notes when signed-in user changes sheet or date range
  useEffect(() => {
    if (user && settings.spreadsheetId && dataSource === 'sheet') {
      setNotes(loadDeclarationNotes(settings.spreadsheetId, settings.startDate, settings.endDate));
    }
  }, [user, dataSource, settings.spreadsheetId, settings.startDate, settings.endDate]);

  // Persist non-sensitive user preferences
  useEffect(() => {
    if (user) {
      saveSettings(settings);
    }
  }, [user, settings]);

  useEffect(() => {
    saveInventorySettings(inventorySettings);
  }, [inventorySettings]);

  useEffect(() => {
    saveLocalServicingDrafts(localServicingDrafts);
  }, [localServicingDrafts]);

  const handleAuthError = useCallback((err: unknown): boolean => {
    if (err instanceof SheetsApiError && err.status === 401) {
      clearAccessToken();
      setToken(null);
      setSheetError('Your Google Sheets session expired. Click "Refresh Data" to reconnect.');
      return true;
    }
    return false;
  }, []);

  const fetchSheetData = useCallback(
    async (
      accessToken: string,
      spreadsheetId: string,
      preferredIssueTab?: string,
      preferredItemTab?: string,
      rawInput?: string,
      preferredOpenJobCardTab?: string | null,
      preferredAceMappingTab?: string | null,
      preferredCurrentStockTab?: string | null,
      options?: {
        silentPermissionError?: boolean;
        persistAsDefaultForAdmin?: boolean;
        preferredFleetCustomerTab?: string | null;
        preferredRevenueReportTab?: string | null;
        forceAutoDetect?: boolean;
      }
    ) => {
      if (!spreadsheetId) return;
      setIsLoadingSheet(true);
      setSheetError(null);
      setPublishNotice(null);

      try {
        const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
        setMetadata(meta);

        const autoResult = await autoDetectTabsWithHeaders(
          spreadsheetId,
          meta.sheetNames,
          accessToken
        );
        const detected = autoResult.tabs;
        const forceAuto = Boolean(options?.forceAutoDetect);
        const nextDetails: AutoTabDetectionMap = { ...autoResult.details };

        const resolveTab = (
          role: keyof AutoTabDetectionMap,
          preferred: string | null | undefined,
          fallback: string
        ): string => {
          if (forceAuto) {
            return fallback;
          }
          if (preferred === '') {
            nextDetails[role] = {
              tabName: '',
              method: 'manual',
              reason: 'Disabled manually',
            };
            return '';
          }
          if (preferred && meta.sheetNames.includes(preferred)) {
            if (preferred !== fallback) {
              nextDetails[role] = {
                tabName: preferred,
                method: 'manual',
                reason: 'Manual selection',
              };
            }
            return preferred;
          }
          return fallback;
        };

        const issueTab = resolveTab(
          'issueReportTab',
          preferredIssueTab,
          detected.issueReportTab
        );
        const itemTab = resolveTab(
          'itemListTab',
          preferredItemTab,
          detected.itemListTab
        );
        const openJobCardTab = resolveTab(
          'openJobCardTab',
          preferredOpenJobCardTab,
          detected.openJobCardTab
        );
        const aceMappingTab = resolveTab(
          'aceMappingTab',
          preferredAceMappingTab,
          detected.aceMappingTab
        );
        const currentStockTab = resolveTab(
          'currentStockTab',
          preferredCurrentStockTab,
          detected.currentStockTab
        );
        const fleetCustomerTab = resolveTab(
          'fleetCustomerTab',
          options?.preferredFleetCustomerTab ?? settings.fleetCustomerTab,
          detected.fleetCustomerTab
        );
        const revenueReportTab = resolveTab(
          'revenueReportTab',
          options?.preferredRevenueReportTab ?? settings.revenueReportTab,
          detected.revenueReportTab
        );

        setAutoDetectionMap(nextDetails);

        if (!issueTab || !itemTab) {
          throw new Error('Could not find worksheet tabs inside this Google Sheet.');
        }

        const [
          issueRows,
          itemRows,
          openJobCardRows,
          aceMappingRows,
          currentStockRows,
          fleetRows,
          revenueRows,
        ] = await Promise.all([
          fetchSheetValues(spreadsheetId, issueTab, accessToken),
          fetchSheetValues(spreadsheetId, itemTab, accessToken),
          openJobCardTab
            ? fetchSheetValues(spreadsheetId, openJobCardTab, accessToken)
            : Promise.resolve(null),
          aceMappingTab
            ? fetchSheetValues(spreadsheetId, aceMappingTab, accessToken)
            : Promise.resolve(null),
          currentStockTab
            ? fetchSheetValues(spreadsheetId, currentStockTab, accessToken)
            : Promise.resolve(null),
          fleetCustomerTab
            ? fetchSheetValues(spreadsheetId, fleetCustomerTab, accessToken).catch(() => null)
            : Promise.resolve(null),
          revenueReportTab
            ? fetchSheetValues(spreadsheetId, revenueReportTab, accessToken).catch(() => null)
            : Promise.resolve(null),
        ]);

        const nextParsedIssues = parseIssueReportTab(issueRows, issueTab);
        const nextParsedItems = parseItemListTab(itemRows, itemTab);
        const nextParsedOpenJobCards = openJobCardRows
          ? parseOpenJobCardTab(openJobCardRows, openJobCardTab)
          : null;
        const nextParsedAceMapping = aceMappingRows
          ? parseAceMappingTab(aceMappingRows, aceMappingTab)
          : null;
        const nextParsedCurrentStock = currentStockRows
          ? parseCurrentStockTab(currentStockRows, currentStockTab)
          : null;
        const nextParsedFleet =
          fleetRows && fleetCustomerTab
            ? parseFleetCustomerTab(fleetRows, fleetCustomerTab)
            : null;
        const nextParsedRevenue =
          revenueRows && revenueReportTab
            ? parseRevenueReportTab(revenueRows, revenueReportTab)
            : null;
        const nextModelGroups = extractModelGroupMappings(nextParsedAceMapping);

        setParsedIssues(nextParsedIssues);
        setInventoryIssues(nextParsedIssues);
        setParsedItems(nextParsedItems);
        setParsedOpenJobCards(nextParsedOpenJobCards);
        setParsedAceMapping(nextParsedAceMapping);
        setParsedCurrentStock(nextParsedCurrentStock);
        if (nextParsedFleet) {
          setParsedFleet(nextParsedFleet);
        }
        if (nextParsedRevenue) {
          setParsedRevenue(nextParsedRevenue);
        } else if (options?.preferredRevenueReportTab === '') {
          setParsedRevenue(null);
        }
        if (nextModelGroups.length > 0) {
          setStoredGoodwillGroups(nextModelGroups);
        }
        setDataSource('sheet');
        setLastSyncedAt(new Date());

        const nextInput = rawInput ?? (settings.spreadsheetInput || meta.spreadsheetId);
        setSettings((prev) => ({
          ...prev,
          spreadsheetId: meta.spreadsheetId,
          spreadsheetTitle: meta.title,
          spreadsheetInput: rawInput ?? (prev.spreadsheetInput || meta.spreadsheetId),
          issueReportTab: issueTab,
          itemListTab: itemTab,
          openJobCardTab,
          aceMappingTab,
          currentStockTab,
          fleetCustomerTab,
          revenueReportTab,
          setupMode: forceAuto ? 'auto' : prev.setupMode ?? 'auto',
        }));

        if (options?.persistAsDefaultForAdmin) {
          if (nextParsedCurrentStock || nextParsedIssues) {
            void publishInventorySnapshot({
              parsedCurrentStock: nextParsedCurrentStock,
              parsedIssues: nextParsedIssues,
              parsedOpenJobCards: nextParsedOpenJobCards,
              parsedAceMapping: nextParsedAceMapping,
              spreadsheetId: meta.spreadsheetId,
              spreadsheetInput: nextInput,
              spreadsheetTitle: meta.title,
              issueReportTab: issueTab,
              itemListTab: itemTab,
              openJobCardTab,
              aceMappingTab,
              currentStockTab,
            })
              .then((savedInvMeta) => {
                setPublishedInventoryMeta(savedInvMeta);
                if (savedInvMeta.stockCount > 0) {
                  setPublishNotice({
                    type: 'ok',
                    text: 'Current Stock and default Google Sheet link updated for all users.',
                  });
                }
              })
              .catch(() => {
                void saveDefaultSheetConfig({
                  spreadsheetId: meta.spreadsheetId,
                  spreadsheetInput: nextInput,
                  spreadsheetTitle: meta.title,
                  issueReportTab: issueTab,
                  itemListTab: itemTab,
                  openJobCardTab,
                  aceMappingTab,
                  currentStockTab,
                }).catch(() => {});
              });
          } else {
            void saveDefaultSheetConfig({
              spreadsheetId: meta.spreadsheetId,
              spreadsheetInput: nextInput,
              spreadsheetTitle: meta.title,
              issueReportTab: issueTab,
              itemListTab: itemTab,
              openJobCardTab,
              aceMappingTab,
              currentStockTab,
            }).catch(() => {
              // Non-blocking: admin can still publish via Publish for Viewers
            });
          }

          if (nextParsedOpenJobCards && nextParsedOpenJobCards.entries.length > 0) {
            void publishVehicleSnapshot({
              parsedOpenJobCards: nextParsedOpenJobCards,
              spreadsheetTitle: meta.title,
            })
              .then((savedVehicleMeta) => {
                setPublishedVehicleMeta(savedVehicleMeta);
              })
              .catch(() => {
                // Non-blocking: admin can retry via Publish for Viewers
              });
          }

          if (nextParsedFleet && nextParsedFleet.rows.length > 0) {
            void publishFleetSnapshot({
              parsedFleet: nextParsedFleet,
              spreadsheetTitle: meta.title,
            })
              .then((savedFleetMeta) => {
                setPublishedFleetMeta(savedFleetMeta);
              })
              .catch(() => {
                // Non-blocking: admin can retry via Publish for Viewers
              });
          }

          if (nextParsedRevenue && (nextParsedRevenue.entries.length > 0 || nextModelGroups.length > 0)) {
            void publishGoodwillSnapshot({
              parsedRevenue: nextParsedRevenue,
              modelGroups: nextModelGroups,
              spreadsheetTitle: meta.title,
              aceMappingTab: aceMappingTab || 'ACE or Non ACE',
            })
              .then((savedGwMeta) => {
                setPublishedGoodwillMeta(savedGwMeta);
              })
              .catch(() => {
                // Non-blocking: admin can retry via Publish for Viewers
              });
          }
        }
      } catch (err) {
        if (handleAuthError(err)) return;
        if (
          options?.silentPermissionError &&
          err instanceof SheetsApiError &&
          (err.status === 403 || err.status === 404)
        ) {
          setAuthNotice(
            'Signed in — showing the latest published snapshot because this Google account does not have access to the source sheet.'
          );
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed to load data from Google Sheets. Please check the URL and permissions.';
        setSheetError(msg);
      } finally {
        setIsLoadingSheet(false);
      }
    },
    [handleAuthError, settings.spreadsheetInput, settings.fleetCustomerTab, settings.revenueReportTab]
  );

  // If a signed-in session already holds an in-memory Google token, auto-refresh once default sheet ID is known
  useEffect(() => {
    if (autoRefreshAttemptedRef.current) return;
    const activeToken = getAccessToken();
    const targetSheetId = settings.spreadsheetId || publishedInventoryMeta?.spreadsheetId || '';
    if (user && activeToken && targetSheetId && dataSource !== 'sheet' && !isLoadingSheet) {
      autoRefreshAttemptedRef.current = true;
      void fetchSheetData(
        activeToken,
        targetSheetId,
        settings.issueReportTab || publishedInventoryMeta?.issueReportTab || undefined,
        settings.itemListTab || publishedInventoryMeta?.itemListTab || undefined,
        settings.spreadsheetInput || publishedInventoryMeta?.spreadsheetInput || undefined,
        settings.openJobCardTab || publishedInventoryMeta?.openJobCardTab || undefined,
        settings.aceMappingTab || publishedInventoryMeta?.aceMappingTab || undefined,
        settings.currentStockTab || publishedInventoryMeta?.currentStockTab || undefined,
        { silentPermissionError: !isAdmin }
      );
    }
  }, [
    user,
    isAdmin,
    dataSource,
    isLoadingSheet,
    settings.spreadsheetId,
    settings.spreadsheetInput,
    settings.issueReportTab,
    settings.itemListTab,
    settings.openJobCardTab,
    settings.aceMappingTab,
    settings.currentStockTab,
    publishedInventoryMeta,
    fetchSheetData,
  ]);

  const handleGoogleLogin = async (): Promise<string | null> => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    setPublishNotice(null);
    try {
      const result = await googleSignIn();
      const verifiedAdmin = await checkIsAdminUser(
        result.user.uid,
        result.user.email,
        result.user.emailVerified
      );
      setUser(result.user);
      setIsAdmin(verifiedAdmin);

      // Record login & block immediately if admin blocked this user
      try {
        const accountStatus = await recordUserLogin(result.user, verifiedAdmin);
        if (accountStatus === 'blocked' && !verifiedAdmin) {
          setIsBlocked(true);
          clearAccessToken();
          setToken(null);
          return null;
        }
        setIsBlocked(false);
      } catch {
        // non-blocking directory check
      }

      setToken(result.accessToken);

      // Resolve target default Google Sheet (local settings -> cached Firestore default -> fresh Firestore fetch)
      let targetId = settings.spreadsheetId || publishedInventoryMeta?.spreadsheetId || '';
      let targetInput = settings.spreadsheetInput || publishedInventoryMeta?.spreadsheetInput || '';
      let targetIssueTab = settings.issueReportTab || publishedInventoryMeta?.issueReportTab || '';
      let targetItemTab = settings.itemListTab || publishedInventoryMeta?.itemListTab || '';
      let targetOpenJcTab = settings.openJobCardTab || publishedInventoryMeta?.openJobCardTab || '';
      let targetAceTab = settings.aceMappingTab || publishedInventoryMeta?.aceMappingTab || '';
      let targetStockTab = settings.currentStockTab || publishedInventoryMeta?.currentStockTab || '';

      if (!targetId) {
        try {
          const latestInv = await loadPublishedInventory();
          if (latestInv?.metadata.spreadsheetId) {
            setPublishedInventoryMeta(latestInv.metadata);
            targetId = latestInv.metadata.spreadsheetId;
            targetInput = latestInv.metadata.spreadsheetInput || targetId;
            targetIssueTab = targetIssueTab || latestInv.metadata.issueReportTab;
            targetItemTab = targetItemTab || latestInv.metadata.itemListTab;
            targetOpenJcTab = targetOpenJcTab || latestInv.metadata.openJobCardTab;
            targetAceTab = targetAceTab || latestInv.metadata.aceMappingTab;
            targetStockTab = targetStockTab || latestInv.metadata.currentStockTab;
          }
        } catch {
          // ignore lookup failure cleanly
        }
      }

      if (targetId) {
        autoRefreshAttemptedRef.current = true;
        await fetchSheetData(
          result.accessToken,
          targetId,
          targetIssueTab || undefined,
          targetItemTab || undefined,
          targetInput || undefined,
          targetOpenJcTab || undefined,
          targetAceTab || undefined,
          targetStockTab || undefined,
          { silentPermissionError: !verifiedAdmin, persistAsDefaultForAdmin: verifiedAdmin }
        );
      } else if (!publishedMeta && !publishedInventoryMeta) {
        setActiveTab('setup');
      }
      return result.accessToken;
    } catch {
      setAuthNotice('Sign-in was cancelled or blocked. Please allow pop-ups and try again.');
      return null;
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    autoRefreshAttemptedRef.current = false;
    await logout();
    setUser(null);
    setIsAdmin(false);
    setIsBlocked(false);
    setToken(null);
    setMetadata(null);
    setSheetError(null);
    setPublishNotice(null);
    setLastSyncedAt(null);
    setParsedOpenJobCards(null);
    setPublishedVehicleJobCards(null);
    setPublishedVehicleMeta(null);
    setParsedAceMapping(null);
    if (activeTab === 'setup' || activeTab === 'users') {
      setActiveTab('dashboard');
    }
    // Reload published viewer snapshots after sign-out so public tabs stay visible
    try {
      const [bundle, invBundle, vehBundle, gwBundle] = await Promise.all([
        loadPublishedReport().catch(() => null),
        loadPublishedInventory().catch(() => null),
        loadPublishedVehicles().catch(() => null),
        loadPublishedGoodwill().catch(() => null),
      ]);
      if (bundle) {
        setPublishedMeta(bundle.metadata);
        setParsedIssues(bundle.parsedIssues);
        setParsedItems(bundle.parsedItems);
        setNotes(bundle.metadata.declarationNotes);
      } else {
        setParsedIssues(null);
        setParsedItems(null);
      }
      if (invBundle) {
        setPublishedInventoryMeta(invBundle.metadata);
        setParsedCurrentStock(invBundle.parsedCurrentStock);
        setInventoryIssues(invBundle.parsedIssues);
      } else {
        setParsedCurrentStock(null);
        setInventoryIssues(null);
      }
      if (vehBundle) {
        setPublishedVehicleMeta(vehBundle.metadata);
        setPublishedVehicleJobCards(vehBundle.parsedOpenJobCards);
      }
      if (gwBundle) {
        setPublishedGoodwillMeta(gwBundle.metadata);
        setParsedRevenue(gwBundle.parsedRevenue);
        setStoredGoodwillGroups(gwBundle.modelGroups);
      }
      setDataSource(
        bundle ||
          invBundle?.parsedCurrentStock ||
          invBundle?.parsedIssues ||
          vehBundle?.parsedOpenJobCards ||
          gwBundle?.parsedRevenue
          ? 'published'
          : 'none'
      );
    } catch {
      // keep existing state cleanly
    }
  };

  const handleConnectSpreadsheet = async (spreadsheetId: string, rawInput: string) => {
    let activeToken = token;
    if (!activeToken) {
      activeToken = await handleGoogleLogin();
      if (!activeToken) return;
    }
    await fetchSheetData(
      activeToken,
      spreadsheetId,
      undefined,
      undefined,
      rawInput,
      undefined,
      undefined,
      undefined,
      { persistAsDefaultForAdmin: isAdmin, forceAutoDetect: true }
    );
    setActiveTab('dashboard');
  };

  const handleAutoDetectAndSync = async (spreadsheetId?: string, rawInput?: string) => {
    const targetId = spreadsheetId || settings.spreadsheetId;
    if (!targetId) return;
    let activeToken = token;
    if (!activeToken) {
      activeToken = await handleGoogleLogin();
      if (!activeToken) return;
    }
    setSettings((prev) => ({ ...prev, setupMode: 'auto' }));
    await fetchSheetData(
      activeToken,
      targetId,
      undefined,
      undefined,
      rawInput || settings.spreadsheetInput || targetId,
      undefined,
      undefined,
      undefined,
      { persistAsDefaultForAdmin: isAdmin, forceAutoDetect: true }
    );
  };

  const handleUpdateTabsAndSync = async (updates: Partial<AppSettings>) => {
    const nextSettings: AppSettings = {
      ...settings,
      ...updates,
      setupMode: updates.setupMode ?? 'manual',
    };
    setSettings(nextSettings);
    if (!nextSettings.spreadsheetId) return;
    let activeToken = token;
    if (!activeToken) {
      activeToken = await handleGoogleLogin();
      if (!activeToken) return;
    }
    await fetchSheetData(
      activeToken,
      nextSettings.spreadsheetId,
      nextSettings.issueReportTab,
      nextSettings.itemListTab,
      nextSettings.spreadsheetInput || undefined,
      nextSettings.openJobCardTab,
      nextSettings.aceMappingTab,
      nextSettings.currentStockTab,
      {
        persistAsDefaultForAdmin: isAdmin,
        preferredFleetCustomerTab: nextSettings.fleetCustomerTab,
        preferredRevenueReportTab: nextSettings.revenueReportTab,
      }
    );
  };

  const handleReloadPublicSnapshots = async () => {
    setIsReloadingPublic(true);
    setPublishNotice(null);
    setSheetError(null);
    try {
      const [bundle, invBundle, vehBundle, fleetBundle, gwBundle] = await Promise.all([
        loadPublishedReport().catch(() => null),
        loadPublishedInventory().catch(() => null),
        loadPublishedVehicles().catch(() => null),
        loadPublishedFleet().catch(() => null),
        loadPublishedGoodwill().catch(() => null),
      ]);

      if (bundle) {
        setPublishedMeta(bundle.metadata);
        setParsedIssues(bundle.parsedIssues);
        setParsedItems(bundle.parsedItems);
        setNotes(bundle.metadata.declarationNotes);
      }
      if (invBundle) {
        setPublishedInventoryMeta(invBundle.metadata);
        if (invBundle.parsedCurrentStock) setParsedCurrentStock(invBundle.parsedCurrentStock);
        if (invBundle.parsedIssues) setInventoryIssues(invBundle.parsedIssues);
      }
      if (vehBundle) {
        setPublishedVehicleMeta(vehBundle.metadata);
        setPublishedVehicleJobCards(vehBundle.parsedOpenJobCards);
      }
      if (fleetBundle) {
        setPublishedFleetMeta(fleetBundle.metadata);
        if (fleetBundle.parsedFleet) setParsedFleet(fleetBundle.parsedFleet);
      }
      if (gwBundle) {
        setPublishedGoodwillMeta(gwBundle.metadata);
        if (gwBundle.parsedRevenue) setParsedRevenue(gwBundle.parsedRevenue);
        if (gwBundle.modelGroups.length > 0) setStoredGoodwillGroups(gwBundle.modelGroups);
      }

      if (
        bundle ||
        invBundle?.parsedCurrentStock ||
        invBundle?.parsedIssues ||
        vehBundle?.parsedOpenJobCards ||
        fleetBundle?.parsedFleet ||
        gwBundle?.parsedRevenue
      ) {
        setDataSource('published');
        setPublishNotice({
          type: 'ok',
          text: 'Latest published data refreshed.',
        });
      } else {
        setPublishNotice({
          type: 'err',
          text: 'No published data found yet. Click Load Sheet to sync from Google Sheets.',
        });
      }
    } catch {
      setPublishNotice({
        type: 'err',
        text: 'Could not refresh published data right now. Please try again.',
      });
    } finally {
      setIsReloadingPublic(false);
    }
  };

  const handleRefresh = async () => {
    if (!token) {
      await handleGoogleLogin();
      return;
    }
    let targetId = settings.spreadsheetId || publishedInventoryMeta?.spreadsheetId || '';
    let targetInput = settings.spreadsheetInput || publishedInventoryMeta?.spreadsheetInput || '';
    let targetIssueTab = settings.issueReportTab || publishedInventoryMeta?.issueReportTab || '';
    let targetItemTab = settings.itemListTab || publishedInventoryMeta?.itemListTab || '';
    let targetOpenJcTab = settings.openJobCardTab || publishedInventoryMeta?.openJobCardTab || '';
    let targetAceTab = settings.aceMappingTab || publishedInventoryMeta?.aceMappingTab || '';
    let targetStockTab = settings.currentStockTab || publishedInventoryMeta?.currentStockTab || '';

    if (!targetId) {
      try {
        const latestInv = await loadPublishedInventory();
        if (latestInv?.metadata.spreadsheetId) {
          setPublishedInventoryMeta(latestInv.metadata);
          targetId = latestInv.metadata.spreadsheetId;
          targetInput = latestInv.metadata.spreadsheetInput || targetId;
          targetIssueTab = targetIssueTab || latestInv.metadata.issueReportTab;
          targetItemTab = targetItemTab || latestInv.metadata.itemListTab;
          targetOpenJcTab = targetOpenJcTab || latestInv.metadata.openJobCardTab;
          targetAceTab = targetAceTab || latestInv.metadata.aceMappingTab;
          targetStockTab = targetStockTab || latestInv.metadata.currentStockTab;
        }
      } catch {
        // ignore lookup failure cleanly
      }
    }

    if (!targetId) {
      setActiveTab('setup');
      return;
    }

    await fetchSheetData(
      token,
      targetId,
      targetIssueTab || undefined,
      targetItemTab || undefined,
      targetInput || undefined,
      targetOpenJcTab || undefined,
      targetAceTab || undefined,
      targetStockTab || undefined,
      {
        silentPermissionError: !isAdmin,
        persistAsDefaultForAdmin: isAdmin,
        preferredRevenueReportTab:
          settings.revenueReportTab || publishedGoodwillMeta?.revenueReportTab || undefined,
      }
    );
  };

  const handlePublishForViewers = async () => {
    const vehicleJobCardsToPublish =
      dataSource === 'sheet'
        ? parsedOpenJobCards
        : publishedVehicleJobCards ?? parsedOpenJobCards;
    if (
      !isAdmin ||
      (!parsedIssues && !parsedCurrentStock && !vehicleJobCardsToPublish && !parsedRevenue)
    )
      return;
    setIsPublishing(true);
    setPublishNotice(null);
    try {
      const sheetId = settings.spreadsheetId || publishedInventoryMeta?.spreadsheetId || '';
      const sheetInput =
        settings.spreadsheetInput || publishedInventoryMeta?.spreadsheetInput || sheetId;
      const sheetTitle =
        settings.spreadsheetTitle ||
        publishedInventoryMeta?.spreadsheetTitle ||
        publishedMeta?.spreadsheetTitle ||
        'Workshop Sheet';

      if (parsedIssues && parsedItems) {
        const savedMeta = await publishReportSnapshot({
          parsedIssues,
          parsedItems,
          parsedOpenJobCards,
          parsedAceMapping,
          workshopName: settings.workshopName,
          spreadsheetTitle: sheetTitle,
          defaultStartDate: settings.startDate,
          defaultEndDate: settings.endDate,
          multiplyOilByPackSize: settings.multiplyOilByPackSize,
          declarationNotes: notes,
        });
        setPublishedMeta(savedMeta);
      }

      const activeIssuesForInventory =
        dataSource === 'sheet' ? parsedIssues : inventoryIssues ?? parsedIssues;
      if (parsedCurrentStock || activeIssuesForInventory) {
        const savedInvMeta = await publishInventorySnapshot({
          parsedCurrentStock,
          parsedIssues: activeIssuesForInventory,
          parsedOpenJobCards,
          parsedAceMapping,
          spreadsheetId: sheetId,
          spreadsheetInput: sheetInput,
          spreadsheetTitle: sheetTitle,
          issueReportTab: settings.issueReportTab || publishedInventoryMeta?.issueReportTab || '',
          itemListTab: settings.itemListTab || publishedInventoryMeta?.itemListTab || '',
          openJobCardTab: settings.openJobCardTab || publishedInventoryMeta?.openJobCardTab || '',
          aceMappingTab: settings.aceMappingTab || publishedInventoryMeta?.aceMappingTab || '',
          currentStockTab:
            settings.currentStockTab || publishedInventoryMeta?.currentStockTab || '',
        });
        setPublishedInventoryMeta(savedInvMeta);
      }

      if (vehicleJobCardsToPublish && vehicleJobCardsToPublish.entries.length > 0) {
        const savedVehicleMeta = await publishVehicleSnapshot({
          parsedOpenJobCards: vehicleJobCardsToPublish,
          spreadsheetTitle: sheetTitle,
        });
        setPublishedVehicleMeta(savedVehicleMeta);
      }

      if (parsedFleet && parsedFleet.rows.length > 0) {
        const savedFleetMeta = await publishFleetSnapshot({
          parsedFleet,
          spreadsheetTitle: sheetTitle,
        });
        setPublishedFleetMeta(savedFleetMeta);
      }

      if (parsedRevenue && parsedRevenue.entries.length > 0) {
        const freshGroups = extractModelGroupMappings(parsedAceMapping);
        const groupsToPublish = freshGroups.length > 0 ? freshGroups : storedGoodwillGroups;
        const savedGwMeta = await publishGoodwillSnapshot({
          parsedRevenue,
          modelGroups: groupsToPublish,
          spreadsheetTitle: sheetTitle,
          aceMappingTab: settings.aceMappingTab || publishedGoodwillMeta?.aceMappingTab || 'ACE or Non ACE',
        });
        setPublishedGoodwillMeta(savedGwMeta);
        if (freshGroups.length > 0) {
          setStoredGoodwillGroups(freshGroups);
        }
      }

      setPublishNotice({
        type: 'ok',
        text: 'Published! Scrap Count, Sales GoodWill, Inventory, Vehicle Info, and Fleet Customers are up to date.',
      });
    } catch (err) {
      setPublishNotice({
        type: 'err',
        text:
          err instanceof Error && !err.message.startsWith('{')
            ? err.message
            : 'Could not publish snapshot. Make sure you are signed in as the verified admin.',
      });
    } finally {
      setIsPublishing(false);
    }
  };

  const handleCopyShareLink = async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setPublishNotice({
        type: 'err',
        text: `Copy this link manually: ${shareUrl}`,
      });
    }
  };

  const handleDisconnectSheet = () => {
    setMetadata(null);
    setSheetError(null);
    setLastSyncedAt(null);
    setParsedOpenJobCards(null);
    setParsedAceMapping(null);
    setParsedCurrentStock(null);
    setParsedRevenue(null);
    setStoredGoodwillGroups([]);
    setSettings((prev) => ({
      ...prev,
      spreadsheetInput: '',
      spreadsheetId: '',
      spreadsheetTitle: '',
      issueReportTab: '',
      itemListTab: '',
      openJobCardTab: '',
      aceMappingTab: '',
      currentStockTab: '',
      revenueReportTab: '',
    }));
    setActiveTab('setup');
  };

  const handleUpdateNote = (rowKey: string, field: keyof DeclarationNotes, value: string) => {
    if (!user) return;
    setNotes((prev) => {
      const next: Record<string, DeclarationNotes> = {
        ...prev,
        [rowKey]: {
          declared: prev[rowKey]?.declared ?? '',
          remarks: prev[rowKey]?.remarks ?? '',
          [field]: value,
        },
      };
      saveDeclarationNotes(settings.spreadsheetId, settings.startDate, settings.endDate, next);
      return next;
    });
  };

  const report = useMemo(() => {
    if (!parsedIssues || !parsedItems) return null;
    return computeReport(
      parsedIssues,
      parsedItems,
      settings.startDate,
      settings.endDate,
      settings.multiplyOilByPackSize,
      parsedOpenJobCards,
      parsedAceMapping
    );
  }, [
    parsedIssues,
    parsedItems,
    parsedOpenJobCards,
    parsedAceMapping,
    settings.startDate,
    settings.endDate,
    settings.multiplyOilByPackSize,
  ]);

  const activeInventoryIssues =
    dataSource === 'sheet' ? parsedIssues : inventoryIssues ?? parsedIssues;

  const inventoryReport = useMemo(() => {
    if (!parsedCurrentStock && !activeInventoryIssues) return null;
    return computeInventoryReport(
      parsedCurrentStock,
      activeInventoryIssues,
      parsedOpenJobCards,
      inventorySettings
    );
  }, [parsedCurrentStock, activeInventoryIssues, parsedOpenJobCards, inventorySettings]);

  const activeVehicleJobCards =
    dataSource === 'sheet'
      ? parsedOpenJobCards
      : publishedVehicleJobCards ?? parsedOpenJobCards;

  const vehicleReport = useMemo(() => {
    if ((user && isBlocked && !isAdmin) || !activeVehicleJobCards) return null;
    return computeVehicleReport(
      activeVehicleJobCards,
      activeInventoryIssues,
      parsedCurrentStock
    );
  }, [user, isBlocked, isAdmin, activeVehicleJobCards, activeInventoryIssues, parsedCurrentStock]);

  const servicingDataset = useMemo(
    () =>
      buildServicingDataset({
        parsedOpenJobCards: activeVehicleJobCards,
        parsedIssues: activeInventoryIssues,
        parsedItems,
        parsedCurrentStock,
        includeCounterSales: servicingIncludeCounterSales,
      }),
    [
      activeVehicleJobCards,
      activeInventoryIssues,
      parsedItems,
      parsedCurrentStock,
      servicingIncludeCounterSales,
    ]
  );

  const handleSaveServicingKit = useCallback(
    async (kit: Omit<ServicingModelKit, 'updatedAt'>) => {
      const saved = await saveServicingModelKit(kit);
      setSavedServicingKits((prev) => ({ ...prev, [saved.modelKey]: saved }));
    },
    []
  );

  const handleDeleteServicingKit = useCallback(async (modelKey: string) => {
    await deleteServicingModelKit(modelKey);
    setSavedServicingKits((prev) => {
      const next = { ...prev };
      delete next[modelKey];
      return next;
    });
  }, []);

  const handleUpdateLocalServicingDraft = useCallback((kit: ServicingModelKit) => {
    setLocalServicingDrafts((prev) => ({ ...prev, [kit.modelKey]: kit }));
  }, []);

  const handleClearLocalServicingDraft = useCallback((modelKey: string) => {
    setLocalServicingDrafts((prev) => {
      if (!(modelKey in prev)) return prev;
      const next = { ...prev };
      delete next[modelKey];
      return next;
    });
  }, []);

  const handleDrillDown = (filter: {
    item: CanonicalItemName | 'ALL';
    bucket: ServiceBucket | 'ALL';
    ace: AceCategory | 'ALL';
  }) => {
    setRecordItemFilter(filter.item);
    setRecordBucketFilter(filter.bucket);
    setRecordAceFilter(filter.ace);
    setActiveTab('records');
  };

  const handleExportCsv = () => {
    if (!report) return;
    const csv = buildDeclarationCsv(
      report,
      settings.workshopName,
      settings.startDate,
      settings.endDate,
      notes
    );
    const filename = `scrap-disposal-${settings.startDate}-to-${settings.endDate}.csv`;
    triggerCsvDownload(filename, csv);
  };

  const applyPresetRange = (preset: 'default' | 'thisMonth' | 'last30' | 'allSheet') => {
    const today = new Date();
    if (preset === 'default') {
      setSettings((prev) => ({ ...prev, startDate: '2026-09-16', endDate: '2026-11-19' }));
      return;
    }
    if (preset === 'thisMonth') {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      const last = new Date(today.getFullYear(), today.getMonth() + 1, 0);
      setSettings((prev) => ({
        ...prev,
        startDate: toIsoDate(first),
        endDate: toIsoDate(last),
      }));
      return;
    }
    if (preset === 'last30') {
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      setSettings((prev) => ({
        ...prev,
        startDate: toIsoDate(start),
        endDate: toIsoDate(today),
      }));
      return;
    }
    if (preset === 'allSheet' && report?.dateBounds.minIso && report?.dateBounds.maxIso) {
      setSettings((prev) => ({
        ...prev,
        startDate: report.dateBounds.minIso!,
        endDate: report.dateBounds.maxIso!,
      }));
    }
  };

  const visibleNavItems = useMemo(
    () =>
      ALL_NAV_ITEMS.filter(
        (item) =>
          (!item.requiresAuth || Boolean(user)) &&
          (!item.adminOnly || isAdmin)
      ),
    [user, isAdmin]
  );

  // Blocked user gate (enforced immediately when admin blocks a user)
  if (user && isBlocked && !isAdmin) {
    return (
      <div className="min-h-screen bg-[#f6f8fa] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-11 h-11 rounded-full bg-red-50 text-red-700 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Access Blocked</h1>
            <p className="text-sm text-slate-600 mt-1">
              Your account ({user.email}) has been blocked by the administrator. Please contact
              the workshop admin to restore access.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center justify-center gap-1.5 w-full py-2.5 px-4 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </div>
    );
  }

  // Show loading spinner while checking initial public snapshots
  if (isLoadingPublic && isLoadingPublicInventory && !authReady) {
    return (
      <div className="min-h-screen bg-[#f6f8fa] flex items-center justify-center">
        <div className="inline-flex items-center gap-2 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-[#1e40af]" aria-hidden="true" />
          Loading workshop report...
        </div>
      </div>
    );
  }

  // If NO report or inventory has been published yet AND user is not signed in, show Google Sign-In screen
  if (
    !isLoadingPublic &&
    !isLoadingPublicInventory &&
    !publishedMeta &&
    !parsedIssues &&
    !parsedCurrentStock &&
    !inventoryIssues &&
    !publishedGoodwillMeta &&
    !parsedRevenue &&
    !user
  ) {
    return (
      <SignedOutScreen
        onSignIn={() => void handleGoogleLogin()}
        isSigningIn={isLoggingIn}
        notice={
          authNotice ??
          publicError ??
          'Sign in with Google to connect your Google Sheet and view the workshop dashboard.'
        }
      />
    );
  }

  const hasSheetData = Boolean(report && parsedItems && parsedIssues);

  return (
    <div className="min-h-screen bg-[#f6f8fa] text-slate-900 flex flex-col">
      {/* Top Bar — clean 3-zone contract */}
      <header className="no-print sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 lg:gap-8">
        {/* Zone 1: Single-line Brand Title */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('dashboard');
          }}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          PTS-A Panchagarh
        </a>

        {/* Zone 2: Desktop single-line nav links */}
        <nav className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium overflow-x-auto">
          {visibleNavItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1e40af] text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 Primary Action (Signed in: Load Sheet | Signed out: Sign in) */}
        {user ? (
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={isLoadingSheet || isLoggingIn}
            title="Reload latest data from Google Sheet"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1e40af] rounded-lg hover:bg-[#1e3a8a] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoadingSheet ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isLoadingSheet ? 'Loading...' : 'Load Sheet'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleGoogleLogin()}
            disabled={isLoggingIn}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isLoggingIn ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            Sign in
          </button>
        )}
      </header>

      {/* Mobile navigation strip (non-sticky to stay well under 15% mobile sticky cap) */}
      <nav
        aria-label="Mobile navigation"
        className="no-print md:hidden bg-white border-b border-slate-200 overflow-x-auto"
      >
        <div className="flex items-center px-3 gap-1 min-w-max">
          {visibleNavItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-3 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'border-[#1e40af] text-[#1e40af]'
                    : 'border-transparent text-slate-600'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content */}
      <main
        id="top"
        className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5"
      >
        {/* Auth notice banner for non-admin attempts */}
        {authNotice && (
          <div
            role="alert"
            className="no-print rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-900 flex items-center justify-between gap-3"
          >
            <span>{authNotice}</span>
            <button
              type="button"
              onClick={() => setAuthNotice(null)}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Sheet Sync & Public Sharing Bar (available to all users across report tabs) */}
        {(hasSheetData ||
          Boolean(parsedCurrentStock) ||
          Boolean(activeVehicleJobCards) ||
          Boolean(parsedRevenue)) &&
          activeTab !== 'setup' &&
          activeTab !== 'users' && (
          <section className="no-print bg-white border border-slate-200 rounded-xl px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-slate-600 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <Globe className="w-3.5 h-3.5 text-[#1e40af]" aria-hidden="true" />
                  {isAdmin ? 'Public Viewer Sharing' : 'Google Sheet Data'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {dataSource === 'sheet'
                    ? 'Viewing live Google Sheet'
                    : 'Viewing published snapshot'}
                </span>
              </div>
              <div className="text-slate-500 font-mono tabular-nums">
                {dataSource === 'sheet' && lastSyncedAt
                  ? `Sheet loaded: ${lastSyncedAt.toLocaleDateString()} ${lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : activeTab === 'salesgoodwill'
                  ? publishedGoodwillMeta?.updatedAt && publishedGoodwillMeta.rowCount > 0
                    ? `Sales GoodWill published: ${publishedGoodwillMeta.updatedAt.toLocaleDateString()} ${publishedGoodwillMeta.updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · v${publishedGoodwillMeta.syncVersion}`
                    : 'Sales GoodWill not published yet'
                  : activeTab === 'vehicles'
                  ? publishedVehicleMeta?.updatedAt && publishedVehicleMeta.jobCardCount > 0
                    ? `Vehicle Info published: ${publishedVehicleMeta.updatedAt.toLocaleDateString()} ${publishedVehicleMeta.updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · v${publishedVehicleMeta.syncVersion}`
                    : 'Vehicle Info not published yet'
                  : activeTab === 'inventory'
                  ? publishedInventoryMeta?.updatedAt && publishedInventoryMeta.stockCount > 0
                    ? `Inventory published: ${publishedInventoryMeta.updatedAt.toLocaleDateString()} ${publishedInventoryMeta.updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · v${publishedInventoryMeta.syncVersion}`
                    : 'Inventory not published yet'
                  : publishedMeta?.updatedAt
                  ? `Last published: ${publishedMeta.updatedAt.toLocaleDateString()} ${publishedMeta.updatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · v${publishedMeta.syncVersion}`
                  : 'Not published yet'}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isAdmin && (
                <button
                  type="button"
                  onClick={() => void handleReloadPublicSnapshots()}
                  disabled={isReloadingPublic || isLoadingSheet}
                  title="Reload latest published data"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isReloadingPublic ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {isReloadingPublic ? 'Refreshing...' : 'Refresh'}
                </button>
              )}

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => void handleCopyShareLink()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                      Link Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy Share Link
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={isLoadingSheet || isLoggingIn}
                title="Reload latest changes directly from Google Sheet"
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isAdmin
                    ? 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-50'
                    : 'text-white bg-[#1e40af] hover:bg-[#1e3a8a]'
                }`}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isLoadingSheet ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {isLoadingSheet ? 'Loading...' : 'Load Sheet'}
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => void handlePublishForViewers()}
                  disabled={isPublishing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1e40af] rounded-lg hover:bg-[#1e3a8a] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isPublishing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {isPublishing ? 'Publishing...' : 'Publish for Viewers'}
                </button>
              )}
            </div>
          </section>
        )}

        {/* Publish feedback */}
        {publishNotice && (
          <div
            role="status"
            className={`no-print rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 ${
              publishNotice.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            <span>{publishNotice.text}</span>
            <button
              type="button"
              onClick={() => setPublishNotice(null)}
              className="text-xs font-semibold underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Global Date Range Picker Bar (Scrap Count views only) */}
        {activeTab !== 'setup' &&
          activeTab !== 'salesgoodwill' &&
          activeTab !== 'inventory' &&
          activeTab !== 'vehicles' &&
          activeTab !== 'users' && (
          <section className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:px-5 sm:py-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Calendar className="w-3.5 h-3.5 text-[#1e40af]" aria-hidden="true" />
                  <span className="font-medium text-slate-700">Report Duration</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatDisplayDate(settings.startDate)} to {formatDisplayDate(settings.endDate)}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <span className="w-10 shrink-0 font-medium">From</span>
                    <input
                      type="date"
                      value={settings.startDate}
                      max={settings.endDate || undefined}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, startDate: e.target.value }))
                      }
                      className="h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af] w-full sm:w-auto"
                    />
                  </label>

                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <span className="w-10 shrink-0 font-medium sm:w-auto sm:ml-1">To</span>
                    <input
                      type="date"
                      value={settings.endDate}
                      min={settings.startDate || undefined}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, endDate: e.target.value }))
                      }
                      className="h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af] w-full sm:w-auto"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPresetRange('default')}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  16/09–19/11/26
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetRange('thisMonth')}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  This Month
                </button>
                <button
                  type="button"
                  onClick={() => applyPresetRange('last30')}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Last 30 Days
                </button>
                {report?.dateBounds.minIso && report?.dateBounds.maxIso && (
                  <button
                    type="button"
                    onClick={() => applyPresetRange('allSheet')}
                    className="px-2.5 py-1.5 text-xs font-medium text-[#1e40af] bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    All Sheet Dates
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              {settings.spreadsheetTitle && (
                <>
                  <span>
                    Source:{' '}
                    <strong className="font-medium text-slate-700">
                      {settings.spreadsheetTitle}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>
                Tabs:{' '}
                {[
                  settings.issueReportTab || 'Issue Report',
                  settings.itemListTab || 'Item List',
                  dataSource === 'sheet' && settings.openJobCardTab ? settings.openJobCardTab : null,
                  dataSource === 'sheet' && settings.aceMappingTab ? settings.aceMappingTab : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {dataSource === 'sheet' && lastSyncedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Synced {lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </>
              )}
              {dataSource === 'published' && publishedMeta?.updatedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Updated {publishedMeta.updatedAt.toLocaleDateString()}{' '}
                    {publishedMeta.updatedAt.toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </>
              )}
            </div>
          </section>
        )}

        {/* Inline Error Banner */}
        {(sheetError || publicError) && activeTab !== 'setup' && (
          <div
            role="alert"
            className="no-print rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
          >
            <span>{sheetError || publicError}</span>
            {user && (
              <button
                type="button"
                onClick={() => setActiveTab('setup')}
                className="text-xs font-semibold text-red-900 underline self-start sm:self-auto cursor-pointer"
              >
                Open Sheet Setup
              </button>
            )}
          </div>
        )}

        {/* Sheet Setup View (any signed-in Google account can load their own sheet) */}
        {user && activeTab === 'setup' && (
          <SheetSetupPanel
            settings={settings}
            metadata={metadata}
            autoDetectionMap={autoDetectionMap}
            issueHeaderStatus={parsedIssues?.headerStatus ?? null}
            itemHeaderStatus={parsedItems?.headerStatus ?? null}
            openJobCardHeaderStatus={parsedOpenJobCards?.headerStatus ?? null}
            aceMappingHeaderStatus={parsedAceMapping?.headerStatus ?? null}
            currentStockHeaderStatus={parsedCurrentStock?.headerStatus ?? null}
            revenueHeaderStatus={parsedRevenue?.headerStatus ?? null}
            currentStockMeta={
              parsedCurrentStock
                ? {
                    stockUpdatedAt: parsedCurrentStock.stockUpdatedAt,
                    warehouseUpdatedAt: parsedCurrentStock.warehouseUpdatedAt,
                  }
                : null
            }
            lookupDiagnostics={report?.lookupDiagnostics ?? null}
            isLoading={isLoadingSheet}
            error={sheetError}
            onConnectSpreadsheet={handleConnectSpreadsheet}
            onAutoDetectAndSync={handleAutoDetectAndSync}
            onUpdateTabsAndSync={handleUpdateTabsAndSync}
            onDisconnectSheet={handleDisconnectSheet}
            onUpdateWorkshopSettings={(updates) =>
              setSettings((prev) => ({ ...prev, ...updates }))
            }
          />
        )}

        {/* Admin Users Management View */}
        {isAdmin && user && activeTab === 'users' && (
          <UsersPanel currentAdminUid={user.uid} />
        )}

        {/* Spare Parts Inventory & 12-Month Demand Forecast View (publicly readable via Firestore snapshot, separate from Scrap Count) */}
        {activeTab === 'inventory' && (
          isLoadingPublicInventory && !parsedCurrentStock ? (
            <div className="space-y-4 animate-pulse">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl" />
                ))}
              </div>
              <div className="h-72 bg-white border border-slate-200 rounded-xl" />
            </div>
          ) : (
            <InventoryDashboard
              report={inventoryReport}
              hasCurrentStock={Boolean(parsedCurrentStock)}
              inventorySettings={inventorySettings}
              onUpdateSettings={(updates) =>
                setInventorySettings((prev) => ({ ...prev, ...updates }))
              }
              onOpenSetup={isAdmin ? () => setActiveTab('setup') : undefined}
            />
          )
        )}

        {/* Vehicle Info View (All Open JobCard joined with Issue Report + Fleet Customer — publicly readable without login) */}
        {activeTab === 'vehicles' && (
          <VehicleInfoDashboard
            report={vehicleReport}
            fleetReport={buildFleetReport(parsedFleet, vehicleReport)}
            isLoadingFleet={isLoadingFleet || isLoadingSheet}
            fleetUpdatedAt={
              dataSource === 'sheet' && parsedFleet
                ? lastSyncedAt
                : publishedFleetMeta?.updatedAt ?? null
            }
            isSignedIn={true}
            isAdmin={isAdmin}
            isLoading={isLoadingVehicles || isLoadingSheet}
            onSignIn={() => void handleGoogleLogin()}
            onOpenSetup={isAdmin ? () => setActiveTab('setup') : undefined}
            lastUpdatedAt={
              dataSource === 'sheet' ? lastSyncedAt : publishedVehicleMeta?.updatedAt ?? null
            }
          />
        )}

        {/* Servicing View (General Servicing Engine Oil & Filters Estimator — publicly readable without login) */}
        {activeTab === 'servicing' && (
          <ServicingDashboard
            dataset={servicingDataset}
            savedKits={savedServicingKits}
            localDrafts={localServicingDrafts}
            includeCounterSales={servicingIncludeCounterSales}
            onToggleIncludeCounterSales={setServicingIncludeCounterSales}
            isAdmin={isAdmin}
            isLoadingKits={isLoadingServicingKits}
            onSaveKitCloud={handleSaveServicingKit}
            onDeleteKitCloud={handleDeleteServicingKit}
            onUpdateLocalDraft={handleUpdateLocalServicingDraft}
            onClearLocalDraft={handleClearLocalServicingDraft}
            onOpenSetup={isAdmin ? () => setActiveTab('setup') : undefined}
            openJobCards={activeVehicleJobCards}
          />
        )}

        {/* Sales GoodWill View (3 official NML Sales Division summary sheets — publicly readable without login) */}
        {activeTab === 'salesgoodwill' && (
          <SalesGoodwillView
            parsedRevenue={parsedRevenue}
            openJobCards={activeVehicleJobCards}
            aceMapping={parsedAceMapping}
            storedModelGroups={storedGoodwillGroups}
            workshopName={settings.workshopName}
            isAdmin={isAdmin}
            isLoading={isLoadingGoodwill || isLoadingSheet}
            lastUpdatedAt={
              dataSource === 'sheet' && parsedRevenue
                ? lastSyncedAt
                : publishedGoodwillMeta?.updatedAt ?? null
            }
            onOpenSetup={isAdmin ? () => setActiveTab('setup') : undefined}
            onRefreshData={isAdmin ? () => void handleRefresh() : undefined}
          />
        )}

        {/* Empty state when signed in but no sheet is connected or published yet */}
        {user && activeTab !== 'setup' && activeTab !== 'salesgoodwill' && activeTab !== 'inventory' && activeTab !== 'vehicles' && activeTab !== 'servicing' && activeTab !== 'users' && !hasSheetData && !isLoadingSheet && (
          <section className="bg-white border border-slate-200 rounded-xl p-8 text-center">
            <h2 className="text-base font-semibold text-slate-900">No Google Sheet Connected</h2>
            <p className="text-sm text-slate-600 mt-1 max-w-md mx-auto">
              Link your Google Sheet containing the Issue Report and Item List tabs to calculate
              your scrap disposal quantities{isAdmin ? ' and publish the report for viewers.' : '.'}
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className="mt-5 px-4 py-2 text-sm font-medium text-white bg-[#1e40af] rounded-lg hover:bg-[#1e3a8a] cursor-pointer"
            >
              Connect Google Sheet
            </button>
          </section>
        )}

        {/* Loading Skeleton */}
        {activeTab !== 'setup' && activeTab !== 'salesgoodwill' && activeTab !== 'vehicles' && activeTab !== 'servicing' && activeTab !== 'users' && (isLoadingSheet || isLoadingPublic) && !hasSheetData && (
          <div className="space-y-4 animate-pulse">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl" />
              ))}
            </div>
            <div className="h-72 bg-white border border-slate-200 rounded-xl" />
          </div>
        )}

        {/* Dashboard View */}
        {activeTab === 'dashboard' && report && (
          <div className="space-y-5">
            {/* 4-column KPI strip */}
            <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                <div className="text-xs font-medium text-slate-500">Total Job Cards</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {report.kpis.uniqueJobCards.toLocaleString('en-US')}
                </div>
                <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  Free {report.kpis.freeJobCards} · Chg {report.kpis.chargeableJobCards}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                <div className="text-xs font-medium text-slate-500">Engine Oil Issued</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatQty(report.kpis.totalOilLiters)}{' '}
                  <span className="text-sm font-medium text-slate-500">Ltr</span>
                </div>
                <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  ACE {formatQty(report.kpis.aceOilLiters)} · Non{' '}
                  {formatQty(report.kpis.nonAceOilLiters)}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                <div className="text-xs font-medium text-slate-500">Filters Issued</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {formatQty(report.kpis.totalFiltersIssued)}{' '}
                  <span className="text-sm font-medium text-slate-500">Nos</span>
                </div>
                <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  Air{' '}
                  {formatQty(
                    report.rows.airFilterPrimary.totalQty +
                      report.rows.airFilterSecondary.totalQty
                  )}{' '}
                  · Fuel {formatQty(report.rows.fuelFilter.totalQty)} · Oil{' '}
                  {formatQty(report.rows.oilFilter.totalQty)}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
                <div className="text-xs font-medium text-slate-500">
                  {report.kpis.totalAmount > 0 ? 'Matched Issue Amount' : 'Matched Issue Lines'}
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {report.kpis.totalAmount > 0
                    ? formatAmount(report.kpis.totalAmount)
                    : report.kpis.matchedLineItems.toLocaleString('en-US')}
                </div>
                <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  {report.kpis.matchedLineItems} matched of {report.issueReportTotalRows} rows
                </div>
              </div>
            </div>

            {/* Official Excel-faithful Declaration Table */}
            <DeclarationTable
              report={report}
              workshopName={settings.workshopName}
              startDate={settings.startDate}
              endDate={settings.endDate}
              notes={notes}
              onUpdateNote={handleUpdateNote}
              onDrillDown={handleDrillDown}
              onExportCsv={handleExportCsv}
              onPrint={() => window.print()}
              multiplyOilByPackSize={settings.multiplyOilByPackSize}
              readOnly={!user}
            />

            {/* Visual breakdowns */}
            <BreakdownCharts report={report} />

            {/* Helpful note if selected date range has zero rows but sheet has other dates */}
            {report.kpis.matchedLineItems === 0 &&
              report.dateBounds.minIso &&
              report.dateBounds.maxIso && (
                <div className="no-print bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs sm:text-sm text-slate-700">
                  <span>
                    No tracked items matched {formatDisplayDate(settings.startDate)} to{' '}
                    {formatDisplayDate(settings.endDate)}. Available dates run from{' '}
                    <strong className="font-mono tabular-nums">
                      {formatDisplayDate(report.dateBounds.minIso)}
                    </strong>{' '}
                    to{' '}
                    <strong className="font-mono tabular-nums">
                      {formatDisplayDate(report.dateBounds.maxIso)}
                    </strong>
                    .
                  </span>
                  <button
                    type="button"
                    onClick={() => applyPresetRange('allSheet')}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#1e40af] rounded-lg hover:bg-[#1e3a8a] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Use Full Sheet Range
                  </button>
                </div>
              )}
          </div>
        )}

        {/* Issue Records View */}
        {activeTab === 'records' && report && (
          <IssueRecordsView
            records={report.matchedIssues}
            itemFilter={recordItemFilter}
            bucketFilter={recordBucketFilter}
            aceFilter={recordAceFilter}
            onChangeItemFilter={setRecordItemFilter}
            onChangeBucketFilter={setRecordBucketFilter}
            onChangeAceFilter={setRecordAceFilter}
          />
        )}

        {/* Job Cards View */}
        {activeTab === 'jobcards' && report && <JobCardsView jobCards={report.jobCards} />}

        {/* Item Codes Catalog View */}
        {activeTab === 'catalog' && report && parsedItems && (
          <ItemCatalogView entries={parsedItems.entries} report={report} />
        )}
      </main>

      {/* Quiet Footer with Account & Sign In/Out */}
      <footer className="no-print border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <div>
            Workshop: <span className="text-slate-700 font-medium">{settings.workshopName}</span>
            {user?.email ? (
              <>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>
                  {isAdmin ? 'Admin' : 'Signed in'}: {user.email}
                </span>
              </>
            ) : (
              <>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>Read-only viewer mode</span>
              </>
            )}
          </div>

          {user ? (
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer self-start sm:self-auto"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Sign out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleGoogleLogin()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer self-start sm:self-auto"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              Sign in with Google
            </button>
          )}
        </div>
      </footer>

      <FloatingChatWidget />
    </div>
  );
}
