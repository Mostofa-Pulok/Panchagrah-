import { useState, useEffect } from 'react';
import { CheckCircle2, Loader2, RefreshCw, Sparkles, Unlink, AlertCircle } from 'lucide-react';
import type {
  AppSettings,
  AutoTabDetectionMap,
  ComputedReport,
  HeaderMatchStatus,
  SheetMetadata,
  SheetSetupMode,
  SheetTabRole,
} from '../types';
import { extractSpreadsheetId } from '../services/sheets';
import { ENGINE_OIL_PACK_SIZE_MAP } from '../utils/reportEngine';

interface SheetSetupPanelProps {
  settings: AppSettings;
  metadata: SheetMetadata | null;
  autoDetectionMap?: AutoTabDetectionMap | null;
  issueHeaderStatus: HeaderMatchStatus | null;
  itemHeaderStatus: HeaderMatchStatus | null;
  openJobCardHeaderStatus: HeaderMatchStatus | null;
  aceMappingHeaderStatus: HeaderMatchStatus | null;
  currentStockHeaderStatus: HeaderMatchStatus | null;
  revenueHeaderStatus?: HeaderMatchStatus | null;
  currentStockMeta?: { stockUpdatedAt: string; warehouseUpdatedAt: string } | null;
  lookupDiagnostics: ComputedReport['lookupDiagnostics'] | null;
  isLoading: boolean;
  error: string | null;
  onConnectSpreadsheet: (spreadsheetId: string, rawInput: string) => Promise<void>;
  onAutoDetectAndSync: (spreadsheetId?: string, rawInput?: string) => Promise<void>;
  onUpdateTabsAndSync: (updates: Partial<AppSettings>) => Promise<void>;
  onDisconnectSheet: () => void;
  onUpdateWorkshopSettings: (updates: Partial<AppSettings>) => void;
}

const TAB_ROLE_META: Array<{
  role: SheetTabRole;
  label: string;
  required?: boolean;
}> = [
  { role: 'issueReportTab', label: 'Issue Report', required: true },
  { role: 'itemListTab', label: 'Item List', required: true },
  { role: 'openJobCardTab', label: 'All Open JobCard' },
  { role: 'aceMappingTab', label: 'ACE or Non ACE' },
  { role: 'currentStockTab', label: 'Current Stock' },
  { role: 'fleetCustomerTab', label: 'Fleet Customer' },
  { role: 'revenueReportTab', label: 'Revenue Report' },
];

export function SheetSetupPanel({
  settings,
  metadata,
  autoDetectionMap,
  issueHeaderStatus,
  itemHeaderStatus,
  openJobCardHeaderStatus,
  aceMappingHeaderStatus,
  currentStockHeaderStatus,
  revenueHeaderStatus,
  currentStockMeta,
  lookupDiagnostics,
  isLoading,
  error,
  onConnectSpreadsheet,
  onAutoDetectAndSync,
  onUpdateTabsAndSync,
  onDisconnectSheet,
  onUpdateWorkshopSettings,
}: SheetSetupPanelProps) {
  const setupMode: SheetSetupMode = settings.setupMode ?? 'auto';
  const [sheetInput, setSheetInput] = useState(settings.spreadsheetInput || settings.spreadsheetId);
  const [workshopName, setWorkshopName] = useState(settings.workshopName);
  const [issueTab, setIssueTab] = useState(settings.issueReportTab);
  const [itemTab, setItemTab] = useState(settings.itemListTab);
  const [openJobCardTab, setOpenJobCardTab] = useState(settings.openJobCardTab);
  const [aceMappingTab, setAceMappingTab] = useState(settings.aceMappingTab);
  const [currentStockTab, setCurrentStockTab] = useState(settings.currentStockTab);
  const [fleetCustomerTab, setFleetCustomerTab] = useState(settings.fleetCustomerTab ?? '');
  const [revenueReportTab, setRevenueReportTab] = useState(settings.revenueReportTab ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setSheetInput(settings.spreadsheetInput || settings.spreadsheetId);
    setWorkshopName(settings.workshopName);
    setIssueTab(settings.issueReportTab);
    setItemTab(settings.itemListTab);
    setOpenJobCardTab(settings.openJobCardTab);
    setAceMappingTab(settings.aceMappingTab);
    setCurrentStockTab(settings.currentStockTab);
    setFleetCustomerTab(settings.fleetCustomerTab ?? '');
    setRevenueReportTab(settings.revenueReportTab ?? '');
  }, [settings]);

  const handleLoadSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const id = extractSpreadsheetId(sheetInput);
    if (!id) {
      setLocalError(
        'Please enter a valid Google Sheets URL (e.g. https://docs.google.com/spreadsheets/d/...) or Spreadsheet ID.'
      );
      return;
    }
    await onConnectSpreadsheet(id, sheetInput.trim());
  };

  const handleApplyTabs = async () => {
    setLocalError(null);
    await onUpdateTabsAndSync({
      setupMode: 'manual',
      issueReportTab: issueTab,
      itemListTab: itemTab,
      openJobCardTab,
      aceMappingTab,
      currentStockTab,
      fleetCustomerTab,
      revenueReportTab,
      workshopName: workshopName.trim() || 'PTS Panchagrah',
    });
  };

  const handleTriggerAutoDetect = async () => {
    setLocalError(null);
    const id = extractSpreadsheetId(sheetInput) || settings.spreadsheetId;
    if (!id) {
      setLocalError(
        'Please enter a valid Google Sheets URL (e.g. https://docs.google.com/spreadsheets/d/...) or Spreadsheet ID.'
      );
      return;
    }
    await onAutoDetectAndSync(id, sheetInput.trim() || settings.spreadsheetInput || id);
  };

  const getTabValue = (role: SheetTabRole): string => {
    switch (role) {
      case 'issueReportTab':
        return settings.issueReportTab;
      case 'itemListTab':
        return settings.itemListTab;
      case 'openJobCardTab':
        return settings.openJobCardTab;
      case 'aceMappingTab':
        return settings.aceMappingTab;
      case 'currentStockTab':
        return settings.currentStockTab;
      case 'fleetCustomerTab':
        return settings.fleetCustomerTab ?? '';
      case 'revenueReportTab':
        return settings.revenueReportTab ?? '';
    }
  };

  const getRowCount = (role: SheetTabRole): number | null => {
    switch (role) {
      case 'issueReportTab':
        return issueHeaderStatus?.rowCount ?? null;
      case 'itemListTab':
        return itemHeaderStatus?.rowCount ?? null;
      case 'openJobCardTab':
        return openJobCardHeaderStatus?.rowCount ?? null;
      case 'aceMappingTab':
        return aceMappingHeaderStatus?.rowCount ?? null;
      case 'currentStockTab':
        return currentStockHeaderStatus?.rowCount ?? null;
      case 'revenueReportTab':
        return revenueHeaderStatus?.rowCount ?? null;
      default:
        return null;
    }
  };

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Google Sheet Connection</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Paste your Google Sheet URL or Spreadsheet ID containing{' '}
              <strong className="font-medium text-slate-700">Issue Report</strong>,{' '}
              <strong className="font-medium text-slate-700">Item List</strong>,{' '}
              <strong className="font-medium text-slate-700">All Open JobCard</strong>, and{' '}
              <strong className="font-medium text-slate-700">ACE or Non ACE</strong> tabs.
            </p>
          </div>
          {settings.spreadsheetId && (
            <button
              type="button"
              onClick={onDisconnectSheet}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer self-start"
            >
              <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
              Unlink Sheet
            </button>
          )}
        </div>

        <form onSubmit={handleLoadSheet} className="space-y-3">
          <div>
            <label
              htmlFor="sheet-url-input"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Google Sheet URL or ID
            </label>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                id="sheet-url-input"
                type="text"
                value={sheetInput}
                onChange={(e) => setSheetInput(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit"
                className="flex-1 h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af] font-mono"
              />
              <button
                type="submit"
                disabled={isLoading}
                className="inline-flex items-center justify-center gap-2 h-10 px-5 text-sm font-medium text-white bg-[#1e40af] rounded-lg hover:bg-[#1e3a8a] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Loading...
                  </>
                ) : (
                  'Load Sheet'
                )}
              </button>
            </div>
          </div>
        </form>

        {(localError || error) && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs sm:text-sm text-red-800"
          >
            {localError || error}
          </div>
        )}

        {metadata && (
          <div className="mt-6 pt-5 border-t border-slate-200 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs text-slate-600">
                Connected workbook:{' '}
                <strong className="text-slate-900 font-semibold">{metadata.title}</strong>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-mono">{metadata.sheetNames.length} tabs detected</span>
              </div>

              <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => onUpdateWorkshopSettings({ setupMode: 'auto' })}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    setupMode === 'auto'
                      ? 'bg-white text-[#1e40af] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Auto Setup
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateWorkshopSettings({ setupMode: 'manual' })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    setupMode === 'manual'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Manual Setup
                </button>
              </div>
            </div>

            {setupMode === 'auto' ? (
              <div className="space-y-4">
                <div className="rounded-lg border border-blue-100 bg-blue-50/60 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="text-xs text-slate-700">
                    <span className="font-semibold text-slate-900">Automatic Tab Detection</span>{' '}
                    matches every tab by its name and column headers — even if a tab is renamed in
                    Google Sheets. Switch to{' '}
                    <button
                      type="button"
                      onClick={() => onUpdateWorkshopSettings({ setupMode: 'manual' })}
                      className="font-medium text-[#1e40af] underline cursor-pointer"
                    >
                      Manual Setup
                    </button>{' '}
                    any time you want to override a tab.
                  </div>
                  <button
                    type="button"
                    onClick={handleTriggerAutoDetect}
                    disabled={isLoading}
                    className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 text-xs font-medium text-white bg-[#1e40af] rounded-lg hover:bg-[#1e3a8a] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Auto-Detect &amp; Sync
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {TAB_ROLE_META.map(({ role, label, required }) => {
                    const tabName = getTabValue(role);
                    const info = autoDetectionMap?.[role];
                    const rowCount = getRowCount(role);
                    const found = Boolean(tabName);
                    const methodLabel =
                      info?.method === 'headers'
                        ? info.reason || 'Matched by headers'
                        : info?.method === 'name'
                          ? 'Matched by tab name'
                          : info?.method === 'manual'
                            ? 'Manual selection'
                            : info?.method === 'fallback'
                              ? 'Fallback tab'
                              : found
                                ? 'Auto-mapped'
                                : 'Not found in sheet';

                    return (
                      <div
                        key={role}
                        className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                          found
                            ? 'border-slate-200 bg-slate-50/70'
                            : 'border-dashed border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {label}
                            {required ? (
                              <span className="ml-1 text-[10px] font-medium text-slate-400">
                                *
                              </span>
                            ) : null}
                          </span>
                          {found ? (
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-emerald-600 shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertCircle
                              className="w-3.5 h-3.5 text-slate-300 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <div
                          className={`mt-1 font-mono truncate ${
                            found ? 'text-slate-800 font-medium' : 'text-slate-400 italic'
                          }`}
                          title={tabName || 'Not detected'}
                        >
                          {tabName || 'None detected'}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="truncate">{methodLabel}</span>
                          {rowCount !== null && (
                            <span className="font-mono tabular-nums shrink-0">
                              {rowCount} rows
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
                    <label
                      htmlFor="workshop-name-input-auto"
                      className="block text-xs font-semibold text-slate-900 mb-1.5"
                    >
                      Workshop Name (Report Header)
                    </label>
                    <input
                      id="workshop-name-input-auto"
                      type="text"
                      value={workshopName}
                      onChange={(e) => {
                        setWorkshopName(e.target.value);
                        onUpdateWorkshopSettings({ workshopName: e.target.value });
                      }}
                      placeholder="PTS Panchagrah"
                      className="w-full h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#1e40af]"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-slate-700">
                      Engine Oil Qty Calculation
                    </span>
                    <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg self-start">
                      <button
                        type="button"
                        onClick={() => onUpdateWorkshopSettings({ multiplyOilByPackSize: true })}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          settings.multiplyOilByPackSize
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Qty × Pack Size (Ltr)
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateWorkshopSettings({ multiplyOilByPackSize: false })}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          !settings.multiplyOilByPackSize
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Direct Qty (Already Ltr)
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="issue-tab-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Issue Report Tab
                </label>
                <select
                  id="issue-tab-select"
                  value={issueTab}
                  onChange={(e) => setIssueTab(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                >
                  {metadata.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="item-tab-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Item List Tab
                </label>
                <select
                  id="item-tab-select"
                  value={itemTab}
                  onChange={(e) => setItemTab(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                >
                  {metadata.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="open-jobcard-tab-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  All Open JobCard Tab (Model Lookup)
                </label>
                <select
                  id="open-jobcard-tab-select"
                  value={openJobCardTab}
                  onChange={(e) => setOpenJobCardTab(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                >
                  <option value="">None (use Issue Report columns)</option>
                  {metadata.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="ace-mapping-tab-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  ACE or Non ACE Tab (Model Mapping)
                </label>
                <select
                  id="ace-mapping-tab-select"
                  value={aceMappingTab}
                  onChange={(e) => setAceMappingTab(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                >
                  <option value="">None (use Issue Report columns)</option>
                  {metadata.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="current-stock-tab-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Current Stock Tab (Inventory Dashboard)
                </label>
                <select
                  id="current-stock-tab-select"
                  value={currentStockTab}
                  onChange={(e) => setCurrentStockTab(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                >
                  <option value="">None (Scrap Count only)</option>
                  {metadata.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="fleet-customer-tab-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Fleet Customer Tab (Vehicle Info)
                </label>
                <select
                  id="fleet-customer-tab-select"
                  value={fleetCustomerTab}
                  onChange={(e) => setFleetCustomerTab(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                >
                  <option value="">None (optional)</option>
                  {metadata.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="revenue-report-tab-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Revenue Report Tab (Sales GoodWill)
                </label>
                <select
                  id="revenue-report-tab-select"
                  value={revenueReportTab}
                  onChange={(e) => setRevenueReportTab(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                >
                  <option value="">None (optional)</option>
                  {metadata.sheetNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="workshop-name-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Workshop Name (Report Header)
                </label>
                <input
                  id="workshop-name-input"
                  type="text"
                  value={workshopName}
                  onChange={(e) => {
                    setWorkshopName(e.target.value);
                    onUpdateWorkshopSettings({ workshopName: e.target.value });
                  }}
                  placeholder="PTS Panchagrah"
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#1e40af]"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-slate-700">Engine Oil Qty Calculation</span>
                <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg self-start">
                  <button
                    type="button"
                    onClick={() => onUpdateWorkshopSettings({ multiplyOilByPackSize: true })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      settings.multiplyOilByPackSize
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Qty × Pack Size (Ltr)
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateWorkshopSettings({ multiplyOilByPackSize: false })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      !settings.multiplyOilByPackSize
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Direct Qty (Already Ltr)
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start sm:self-end">
                <button
                  type="button"
                  onClick={handleTriggerAutoDetect}
                  disabled={isLoading}
                  className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 text-xs font-medium text-[#1e40af] bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  Auto-Detect Tabs
                </button>
                <button
                  type="button"
                  onClick={handleApplyTabs}
                  disabled={isLoading}
                  className="inline-flex items-center justify-center gap-2 h-10 px-4 text-xs sm:text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Apply Tabs &amp; Refresh
                </button>
              </div>
            </div>
            </>
            )}
          </div>
        )}
      </section>

      {/* Column Verification Audit */}
      {(issueHeaderStatus ||
        itemHeaderStatus ||
        openJobCardHeaderStatus ||
        aceMappingHeaderStatus ||
        currentStockHeaderStatus ||
        revenueHeaderStatus) && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Detected Sheet Columns</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              This only lists the header names the app read from each tab of your Google Sheet so
              you can confirm everything loaded properly.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
            {[
              { label: 'Issue Report', status: issueHeaderStatus },
              { label: 'Item List', status: itemHeaderStatus },
              { label: 'All Open JobCard', status: openJobCardHeaderStatus },
              { label: 'ACE or Non ACE', status: aceMappingHeaderStatus },
              { label: 'Current Stock', status: currentStockHeaderStatus },
              { label: 'Revenue Report', status: revenueHeaderStatus },
            ].map(({ label, status }) =>
              status ? (
                <div key={label} className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {label} ({status.tabName})
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {status.rowCount} rows
                    </span>
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {status.headers.length > 0 ? status.headers.join(' · ') : 'No headers found'}
                  </p>
                  {label === 'Current Stock' &&
                    (currentStockMeta?.stockUpdatedAt || currentStockMeta?.warehouseUpdatedAt) && (
                      <p className="text-slate-500 font-mono tabular-nums">
                        D1 (Stock): {currentStockMeta.stockUpdatedAt || '-'} · Q1 (Warehouse):{' '}
                        {currentStockMeta.warehouseUpdatedAt || '-'}
                      </p>
                    )}
                  {status.missingColumns.length > 0 && (
                    <p className="text-red-700 font-medium">
                      Missing expected columns: {status.missingColumns.join(', ')}
                    </p>
                  )}
                </div>
              ) : null
            )}
          </div>
        </section>
      )}

      {/* Relational Model & ACE Lookup Audit */}
      {lookupDiagnostics && lookupDiagnostics.oilRowsTotal > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="mb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Engine Oil Model &amp; ACE Lookup Audit
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Chain: Issue Report (Job Card No) → All Open JobCard (Model) → ACE or Non ACE
              (Category) for the currently selected date range.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pb-4 border-b border-slate-100">
            <div>
              <div className="text-slate-500">Engine Oil Rows</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {lookupDiagnostics.oilRowsTotal}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Model Resolved via Job Card</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {lookupDiagnostics.jobCardsMatchedModel} / {lookupDiagnostics.oilRowsTotal}
              </div>
            </div>
            <div>
              <div className="text-slate-500">ACE / Non ACE Matched</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {lookupDiagnostics.modelsMatchedAce} / {lookupDiagnostics.oilRowsTotal}
              </div>
            </div>
          </div>

          {lookupDiagnostics.unmatchedJobCards.length === 0 &&
          lookupDiagnostics.unmatchedModels.length === 0 ? (
            <p className="pt-3 text-xs text-emerald-800 font-medium">
              All Engine Oil rows resolved cleanly to a vehicle Model and ACE / Non ACE category.
            </p>
          ) : (
            <div className="pt-4 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
              {lookupDiagnostics.unmatchedJobCards.length > 0 && (
                <div>
                  <div className="font-semibold text-amber-900 mb-1.5">
                    Unmatched Job Cards (no Model found in All Open JobCard)
                  </div>
                  <div className="divide-y divide-slate-100 border-t border-slate-100 max-h-48 overflow-y-auto">
                    {lookupDiagnostics.unmatchedJobCards.slice(0, 20).map((item) => (
                      <div key={item.jobCardNo} className="flex items-center justify-between py-1.5">
                        <span className="font-mono text-slate-800">{item.jobCardNo}</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {item.count} row{item.count === 1 ? '' : 's'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {lookupDiagnostics.unmatchedModels.length > 0 && (
                <div>
                  <div className="font-semibold text-amber-900 mb-1.5">
                    Unmatched Models (add to ACE or Non ACE tab)
                  </div>
                  <div className="divide-y divide-slate-100 border-t border-slate-100 max-h-48 overflow-y-auto">
                    {lookupDiagnostics.unmatchedModels.slice(0, 20).map((item) => (
                      <div key={item.model} className="flex items-center justify-between py-1.5">
                        <span className="font-mono text-slate-800">{item.model}</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {item.count} row{item.count === 1 ? '' : 's'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Column Guide */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">Expected Google Sheet Format</h3>
        <div className="space-y-3 text-xs text-slate-600">
          <div>
            <div className="font-semibold text-slate-900 mb-1">Tab 1: Issue Report</div>
            <p className="font-mono text-[11px] leading-relaxed text-slate-700">
              SL · Purchase Type · Item Code · Description · Add&apos;l Description · Group · Job
              Card No · Issue Date · Issue Type · Qty · Unit Price · Amount
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100">
            <div className="font-semibold text-slate-900 mb-1">Tab 2: Item List</div>
            <p className="font-mono text-[11px] leading-relaxed text-slate-700">
              SL · Item Code · Discription · Item Name · Pack Size/ Qty. · Unit
            </p>
            <p className="mt-1.5 text-slate-500">
              Recognized Item Names: Engine Oil, Air Filter (Primary), Air Filter (Secondary), Fuel
              Filter, Oil Filter. Free/Warranty rows match any Issue Type containing &ldquo;Free&rdquo;
              or &ldquo;Warranty&rdquo;; all other types are grouped under Chargeable.
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100">
            <div className="font-semibold text-slate-900 mb-1">Tab 3: All Open JobCard</div>
            <p className="font-mono text-[11px] leading-relaxed text-slate-700">
              SL · Job Card No · Service Type · Job Date · Customer Name · Model · Veh. Reg. No ·
              KM · Engine No · Chassis No · Floor Group · Close Status · Bill Status · Labour Amt ·
              Spare Amt
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100">
            <div className="font-semibold text-slate-900 mb-1">Tab 4: ACE or Non ACE</div>
            <p className="font-mono text-[11px] leading-relaxed text-slate-700">
              Sl No · Model · ACE · Non ACE · ACE or Non ACE
            </p>
            <p className="mt-1.5 text-slate-500">
              Linked automatically via Job Card No → Model → ACE or Non ACE.
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100">
            <div className="font-semibold text-slate-900 mb-1">
              Tab 5: Current Stock (Header on Row 2 · Inventory Dashboard)
            </div>
            <p className="font-mono text-[11px] leading-relaxed text-slate-700">
              SL · Itemcode · Alternator ItemCode · Discription · MRP · Type · F/L · Qty · Location
              · O2 · Group · Model · PTS Offer Price · Regular Offer Price (OTC) · Cat · Ob · SPD
              Stock · SPD TR · KP WH
            </p>
            <p className="mt-1.5 text-slate-500">
              Row 1 cell <strong className="font-medium text-slate-700">D1</strong> = Current Stock
              update date · cell <strong className="font-medium text-slate-700">Q1</strong> =
              Warehouse stock update date. Used only by the separate Inventory tab (Scrap Count is
              untouched).
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100">
            <div className="font-semibold text-slate-900 mb-1">
              Tab 6: Revenue Report (Sales GoodWill)
            </div>
            <p className="font-mono text-[11px] leading-relaxed text-slate-700">
              Labor A–I (Col D = Job Card No, Col H = Labor Amt) · Spare Parts K–V (Col N = Job
              Card No, Col U = S/Parts &amp; Oil Amt)
            </p>
            <p className="mt-1.5 text-slate-500">
              Filters only <strong className="font-medium text-slate-700">C_</strong> credit job
              cards, matches Customer Name / Model / Vehicle Reg. (Col G) from{' '}
              <strong className="font-medium text-slate-700">All Open JobCard</strong>, and groups
              via <strong className="font-medium text-slate-700">ACE or Non ACE</strong> Col B →
              Col F.
            </p>
          </div>
        </div>
      </section>

      {/* Engine Oil Pack Size Reference */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="mb-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Engine Oil Item Code Conversion (Issue Qty 1 → Ltr)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Applied automatically when &ldquo;Qty × Pack Size (Ltr)&rdquo; is active. Other Engine
            Oil codes use the Pack Size column from Item List.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 divide-y sm:divide-y-0 border-t border-slate-100 pt-2">
          {Object.entries(ENGINE_OIL_PACK_SIZE_MAP).map(([code, liters]) => (
            <div
              key={code}
              className="flex items-center justify-between py-1.5 border-b border-slate-100 text-xs"
            >
              <span className="font-mono tabular-nums text-slate-800">{code}</span>
              <span className="font-mono tabular-nums font-semibold text-[#1e40af]">
                {liters} Ltr
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
