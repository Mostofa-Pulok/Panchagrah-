import type { SheetMetadata } from '../types';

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
