import type {
  AutoTabDetectionMap,
  DetectedTabMatch,
  SheetMetadata,
  SheetTabRole,
} from '../types';

export class SheetsApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }

  // Raw spreadsheet IDs are typically 25+ alphanumeric/hyphen/underscore chars
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function buildApiErrorMessage(status: number, fallback: string): string {
  if (status === 401) {
    return 'Your Google session has expired. Please sign in again to refresh spreadsheet access.';
  }
  if (status === 403) {
    return 'Access denied. Make sure your signed-in Google account has view access to this spreadsheet.';
  }
  if (status === 404) {
    return 'Spreadsheet not found. Double-check the Google Sheet URL or ID.';
  }
  return fallback || `Google Sheets request failed (HTTP ${status}).`;
}

export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string
): Promise<SheetMetadata> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=spreadsheetId,properties.title,sheets.properties.title`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    let apiMessage = '';
    try {
      const errBody = await res.json();
      apiMessage = errBody?.error?.message ?? '';
    } catch {
      // ignore non-JSON body
    }
    throw new SheetsApiError(buildApiErrorMessage(res.status, apiMessage), res.status);
  }

  const data = await res.json();
  const sheetNames: string[] = Array.isArray(data.sheets)
    ? data.sheets
        .map((s: { properties?: { title?: string } }) => s?.properties?.title)
        .filter((name: unknown): name is string => typeof name === 'string' && name.length > 0)
    : [];

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    sheetNames,
  };
}

export async function fetchSheetValues(
  spreadsheetId: string,
  sheetName: string,
  accessToken: string
): Promise<string[][]> {
  const escapedTab = sheetName.replace(/'/g, "''");
  const range = encodeURIComponent(`'${escapedTab}'`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${range}?valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    let apiMessage = '';
    try {
      const errBody = await res.json();
      apiMessage = errBody?.error?.message ?? '';
    } catch {
      // ignore non-JSON body
    }
    throw new SheetsApiError(
      buildApiErrorMessage(res.status, apiMessage || `Could not read tab "${sheetName}".`),
      res.status
    );
  }

  const data = await res.json();
  if (!Array.isArray(data.values)) {
    return [];
  }

  return data.values.map((row: unknown[]) =>
    Array.isArray(row) ? row.map((cell) => (cell == null ? '' : String(cell))) : []
  );
}

export function detectDefaultTabs(sheetNames: string[]): {
  issueReportTab: string;
  itemListTab: string;
  openJobCardTab: string;
  aceMappingTab: string;
  currentStockTab: string;
  fleetCustomerTab: string;
  revenueReportTab: string;
} {
  const findBest = (patterns: RegExp[]): string => {
    for (const pattern of patterns) {
      const match = sheetNames.find((name) => pattern.test(name.trim()));
      if (match) return match;
    }
    return '';
  };

  const issueReportTab =
    findBest([/^issue\s*report$/i, /issue\s*report/i, /\bissue\b/i, /\breport\b/i]) ||
    sheetNames[0] ||
    '';

  const itemListTab =
    findBest([/^item\s*list$/i, /item\s*list/i, /\bitem\b/i, /catalog/i, /\blist\b/i]) ||
    sheetNames.find((n) => n !== issueReportTab) ||
    sheetNames[0] ||
    '';

  const openJobCardTab = findBest([
    /^all\s*open\s*job\s*card$/i,
    /all\s*open\s*job/i,
    /open\s*job\s*card/i,
    /job\s*card/i,
  ]);

  const aceMappingTab = findBest([
    /^ace\s*or\s*non\s*ace$/i,
    /ace\s*or\s*non/i,
    /non\s*ace/i,
    /\bace\b/i,
  ]);

  const resolvedOpenJc =
    openJobCardTab === issueReportTab || openJobCardTab === itemListTab ? '' : openJobCardTab;
  const resolvedAce =
    aceMappingTab === issueReportTab ||
    aceMappingTab === itemListTab ||
    aceMappingTab === resolvedOpenJc
      ? ''
      : aceMappingTab;

  const currentStockMatch = sheetNames.find((name) => {
    if (
      name === issueReportTab ||
      name === itemListTab ||
      name === resolvedOpenJc ||
      name === resolvedAce
    ) {
      return false;
    }
    const trimmed = name.trim();
    return /^current\s*stock$/i.test(trimmed) || /current\s*stock/i.test(trimmed) || /\bstock\b/i.test(trimmed);
  });

  const resolvedCurrentStock = currentStockMatch ?? '';

  const usedTabs = new Set([
    issueReportTab,
    itemListTab,
    resolvedOpenJc,
    resolvedAce,
    resolvedCurrentStock,
  ]);

  const fleetCustomerMatch = sheetNames.find((name) => {
    if (usedTabs.has(name)) return false;
    const trimmed = name.trim();
    return /^fleet\s*customers?$/i.test(trimmed) || /fleet\s*customer/i.test(trimmed) || /\bfleet\b/i.test(trimmed);
  });

  if (fleetCustomerMatch) {
    usedTabs.add(fleetCustomerMatch);
  }

  const revenueReportMatch = sheetNames.find((name) => {
    if (usedTabs.has(name)) return false;
    const trimmed = name.trim();
    return (
      /^revenue\s*report$/i.test(trimmed) ||
      /revenue\s*report/i.test(trimmed) ||
      /\brevenue\b/i.test(trimmed)
    );
  });

  return {
    issueReportTab,
    itemListTab,
    openJobCardTab: resolvedOpenJc,
    aceMappingTab: resolvedAce,
    currentStockTab: resolvedCurrentStock,
    fleetCustomerTab: fleetCustomerMatch ?? '',
    revenueReportTab: revenueReportMatch ?? '',
  };
}

const ALL_TAB_ROLES: SheetTabRole[] = [
  'issueReportTab',
  'itemListTab',
  'openJobCardTab',
  'aceMappingTab',
  'currentStockTab',
  'fleetCustomerTab',
  'revenueReportTab',
];

function detectTabsByNameStrict(sheetNames: string[]): Partial<Record<SheetTabRole, string>> {
  const used = new Set<string>();
  const pick = (patterns: RegExp[]): string => {
    for (const pattern of patterns) {
      const match = sheetNames.find(
        (name) => !used.has(name) && pattern.test(name.trim())
      );
      if (match) {
        used.add(match);
        return match;
      }
    }
    return '';
  };

  const result: Partial<Record<SheetTabRole, string>> = {};
  const issue = pick([/^issue\s*report$/i, /issue\s*report/i, /\bissue\b/i]);
  if (issue) result.issueReportTab = issue;

  const item = pick([/^item\s*list$/i, /item\s*list/i, /\bitem\b/i, /catalog/i]);
  if (item) result.itemListTab = item;

  const openJc = pick([
    /^all\s*open\s*job\s*card$/i,
    /all\s*open\s*job/i,
    /open\s*job\s*card/i,
    /job\s*card/i,
  ]);
  if (openJc) result.openJobCardTab = openJc;

  const ace = pick([
    /^ace\s*or\s*non\s*ace$/i,
    /ace\s*or\s*non/i,
    /non\s*ace/i,
    /\bace\b/i,
  ]);
  if (ace) result.aceMappingTab = ace;

  const stock = pick([/^current\s*stock$/i, /current\s*stock/i, /\bstock\b/i]);
  if (stock) result.currentStockTab = stock;

  const fleet = pick([
    /^fleet\s*customers?$/i,
    /fleet\s*customer/i,
    /\bfleet\b/i,
  ]);
  if (fleet) result.fleetCustomerTab = fleet;

  const revenue = pick([
    /^revenue\s*report$/i,
    /revenue\s*report/i,
    /\brevenue\b/i,
    /goodwill/i,
  ]);
  if (revenue) result.revenueReportTab = revenue;

  return result;
}

export async function fetchSheetPreviewBatch(
  spreadsheetId: string,
  sheetNames: string[],
  accessToken: string,
  maxRows = 6
): Promise<Record<string, string[][]>> {
  if (sheetNames.length === 0) return {};
  const ranges = sheetNames
    .map((name) => {
      const escaped = name.replace(/'/g, "''");
      return `ranges=${encodeURIComponent(`'${escaped}'!A1:Z${maxRows}`)}`;
    })
    .join('&');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new SheetsApiError(
      buildApiErrorMessage(res.status, 'Could not inspect tab headers automatically.'),
      res.status
    );
  }

  const data = await res.json();
  const out: Record<string, string[][]> = {};
  const valueRanges: Array<{ values?: unknown[][] }> = Array.isArray(data.valueRanges)
    ? data.valueRanges
    : [];

  sheetNames.forEach((name, idx) => {
    const vr = valueRanges[idx];
    if (vr && Array.isArray(vr.values)) {
      out[name] = vr.values.map((row) =>
        Array.isArray(row) ? row.map((cell) => (cell == null ? '' : String(cell))) : []
      );
    } else {
      out[name] = [];
    }
  });

  return out;
}

function scoreTabForRole(
  rows: string[][],
  role: SheetTabRole
): { score: number; reason: string } {
  if (!rows || rows.length === 0) return { score: 0, reason: '' };

  const headerNorm = rows
    .slice(0, 5)
    .flat()
    .map((c) => c.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter(Boolean);
  const allText = headerNorm.join(' | ');
  const rawSample = rows
    .flat()
    .map((c) => c.trim())
    .filter(Boolean);

  const has = (re: RegExp) => headerNorm.some((h) => re.test(h));
  const matchedLabels: string[] = [];
  let score = 0;

  switch (role) {
    case 'issueReportTab': {
      if (has(/issue\s*date/)) {
        score += 4;
        matchedLabels.push('Issue Date');
      }
      if (has(/issue\s*type/)) {
        score += 4;
        matchedLabels.push('Issue Type');
      }
      if (has(/job\s*card/)) {
        score += 2;
        matchedLabels.push('Job Card No');
      }
      if (has(/item\s*code/)) {
        score += 2;
        matchedLabels.push('Item Code');
      }
      if (has(/\bqty\b/)) {
        score += 1;
        matchedLabels.push('Qty');
      }
      if (has(/purchase\s*type/)) {
        score += 2;
        matchedLabels.push('Purchase Type');
      }
      break;
    }
    case 'itemListTab': {
      if (has(/item\s*name/)) {
        score += 4;
        matchedLabels.push('Item Name');
      }
      if (has(/pack\s*size/)) {
        score += 4;
        matchedLabels.push('Pack Size');
      }
      if (has(/item\s*code/)) {
        score += 2;
        matchedLabels.push('Item Code');
      }
      if (has(/discription|description/)) {
        score += 1;
        matchedLabels.push('Description');
      }
      if (has(/issue\s*date|issue\s*type/)) {
        score -= 6;
      }
      break;
    }
    case 'openJobCardTab': {
      if (has(/veh\.?\s*reg|reg\.?\s*no/)) {
        score += 4;
        matchedLabels.push('Veh. Reg. No');
      }
      if (has(/service\s*type/)) {
        score += 3;
        matchedLabels.push('Service Type');
      }
      if (has(/floor\s*group/)) {
        score += 3;
        matchedLabels.push('Floor Group');
      }
      if (has(/chassis/)) {
        score += 2;
        matchedLabels.push('Chassis No');
      }
      if (has(/job\s*card/)) {
        score += 2;
        matchedLabels.push('Job Card No');
      }
      if (has(/close\s*status|bill\s*status/)) {
        score += 2;
        matchedLabels.push('Status');
      }
      if (has(/issue\s*date|issue\s*type/)) {
        score -= 5;
      }
      break;
    }
    case 'aceMappingTab': {
      if (has(/ace\s*or\s*non/)) {
        score += 6;
        matchedLabels.push('ACE or Non ACE');
      }
      if (has(/^ace$/) && has(/non\s*ace/)) {
        score += 5;
        matchedLabels.push('ACE / Non ACE');
      }
      if (has(/\bmodel\b/)) {
        score += 2;
        matchedLabels.push('Model');
      }
      if (has(/goodwill|division|group/)) {
        score += 1;
      }
      if (headerNorm.length > 40) {
        score -= 2;
      }
      break;
    }
    case 'currentStockTab': {
      if (has(/spd\s*stock|kp\s*wh|spd\s*tr/)) {
        score += 5;
        matchedLabels.push('WH Stock');
      }
      if (has(/pts\s*offer|regular\s*offer|\botc\b/)) {
        score += 4;
        matchedLabels.push('Offer Price');
      }
      if (has(/alternator\s*item/)) {
        score += 3;
        matchedLabels.push('Alt ItemCode');
      }
      if (has(/^f\/l$/)) {
        score += 2;
        matchedLabels.push('F/L');
      }
      if (has(/item\s*code|itemcode/) && has(/\bmrp\b/)) {
        score += 4;
        matchedLabels.push('Itemcode + MRP');
      }
      break;
    }
    case 'fleetCustomerTab': {
      if (has(/fleet\s*size|total\s*fleet/)) {
        score += 5;
        matchedLabels.push('Fleet Size');
      }
      if (has(/\bfleet\b/)) {
        score += 3;
        matchedLabels.push('Fleet');
      }
      if (has(/customer/) && has(/chassis|reg|vehicle/)) {
        score += 3;
        matchedLabels.push('Customer + Vehicle');
      }
      if (has(/company|owner|party/) && has(/chassis|reg/)) {
        score += 2;
        matchedLabels.push('Owner + Vehicle');
      }
      if (has(/job\s*card|service\s*type/)) {
        score -= 4;
      }
      break;
    }
    case 'revenueReportTab': {
      const jcHeaderCount = headerNorm.filter((h) => /job\s*card/.test(h)).length;
      if (jcHeaderCount >= 2) {
        score += 5;
        matchedLabels.push('Dual Job Card columns');
      }
      if (has(/labor|labour/) && has(/spare|s\/parts|parts|oil/)) {
        score += 5;
        matchedLabels.push('Labor & Parts');
      }
      const creditJcSample = rawSample.some((v) => /^C_\d{2,}/i.test(v));
      if (creditJcSample) {
        score += 4;
        matchedLabels.push('C_ job cards');
      }
      if (/revenue|goodwill/i.test(allText)) {
        score += 2;
        matchedLabels.push('Revenue header');
      }
      break;
    }
  }

  return {
    score,
    reason: matchedLabels.length > 0 ? `Headers: ${matchedLabels.slice(0, 3).join(', ')}` : '',
  };
}

export async function autoDetectTabsWithHeaders(
  spreadsheetId: string,
  sheetNames: string[],
  accessToken: string
): Promise<{
  tabs: Record<SheetTabRole, string>;
  details: AutoTabDetectionMap;
}> {
  const strict = detectTabsByNameStrict(sheetNames);
  const details = {} as AutoTabDetectionMap;
  const usedTabs = new Set<string>();

  for (const role of ALL_TAB_ROLES) {
    const matched = strict[role];
    if (matched) {
      usedTabs.add(matched);
      details[role] = {
        tabName: matched,
        method: 'name',
        reason: 'Matched by tab name',
      };
    } else {
      details[role] = {
        tabName: '',
        method: 'missing',
        reason: 'Not detected',
      };
    }
  }

  const missingRoles = ALL_TAB_ROLES.filter((role) => !details[role].tabName);
  const unusedTabs = sheetNames.filter((name) => !usedTabs.has(name));

  // If any role wasn't matched by name and there are remaining tabs, inspect top 6 rows in 1 batch call
  if (missingRoles.length > 0 && unusedTabs.length > 0) {
    try {
      const previews = await fetchSheetPreviewBatch(
        spreadsheetId,
        unusedTabs,
        accessToken,
        6
      );

      const candidates: Array<{
        role: SheetTabRole;
        tabName: string;
        score: number;
        reason: string;
      }> = [];

      for (const role of missingRoles) {
        for (const tabName of unusedTabs) {
          const { score, reason } = scoreTabForRole(previews[tabName] ?? [], role);
          const minThreshold = role === 'aceMappingTab' ? 4 : 5;
          if (score >= minThreshold) {
            candidates.push({ role, tabName, score, reason });
          }
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      const assignedRoles = new Set<SheetTabRole>();
      for (const c of candidates) {
        if (assignedRoles.has(c.role) || usedTabs.has(c.tabName)) continue;
        assignedRoles.add(c.role);
        usedTabs.add(c.tabName);
        details[c.role] = {
          tabName: c.tabName,
          method: 'headers',
          reason: c.reason,
        };
      }
    } catch {
      // Graceful fallback to name-only matching if batch preview fails
    }
  }

  // Final fallback for required core tabs only (keeps Scrap Count working even on single-tab sheets)
  if (!details.issueReportTab.tabName && sheetNames[0]) {
    const fallback = sheetNames.find((n) => !usedTabs.has(n)) || sheetNames[0];
    usedTabs.add(fallback);
    details.issueReportTab = {
      tabName: fallback,
      method: 'fallback',
      reason: 'Defaulted to first tab',
    };
  }
  if (!details.itemListTab.tabName && sheetNames[0]) {
    const fallback =
      sheetNames.find((n) => !usedTabs.has(n)) ||
      sheetNames.find((n) => n !== details.issueReportTab.tabName) ||
      sheetNames[0];
    usedTabs.add(fallback);
    details.itemListTab = {
      tabName: fallback,
      method: 'fallback',
      reason: 'Defaulted to next available tab',
    };
  }

  const tabs: Record<SheetTabRole, string> = {
    issueReportTab: details.issueReportTab.tabName,
    itemListTab: details.itemListTab.tabName,
    openJobCardTab: details.openJobCardTab.tabName,
    aceMappingTab: details.aceMappingTab.tabName,
    currentStockTab: details.currentStockTab.tabName,
    fleetCustomerTab: details.fleetCustomerTab.tabName,
    revenueReportTab: details.revenueReportTab.tabName,
  };

  return { tabs, details };
}
