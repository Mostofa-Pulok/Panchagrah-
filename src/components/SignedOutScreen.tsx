import { FileSpreadsheet, Loader2 } from 'lucide-react';

interface SignedOutScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

function GoogleIcon() {
  return (
    <svg
      version="1.1"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      className="gsi-material-button-icon"
      aria-hidden="true"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
      <path fill="none" d="M0 0h48v48H0z" />
    </svg>
  );
}

export function SignedOutScreen({ onSignIn, isSigningIn, notice }: SignedOutScreenProps) {
  return (
    <div className="min-h-screen bg-[#f6f8fa] text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-4 sm:px-8 h-14 flex items-center justify-between">
        <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Nitol Motors Service
        </span>
        <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
          Scrap Disposal Reporting
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 sm:p-10">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 mb-4">
            <FileSpreadsheet className="w-4 h-4 text-[#1e40af]" aria-hidden="true" />
            <span>Google Sheets Integration</span>
            <span aria-hidden="true">·</span>
            <span>Read-Only Access</span>
          </div>

          <h1
            className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 leading-tight mb-3"
            style={{ textWrap: 'balance' }}
          >
            Monthly Scrap Disposal Management Dashboard
          </h1>

          <p className="text-sm sm:text-base text-slate-600 leading-relaxed mb-6">
            Connect your Google account to read your workshop spreadsheet directly. Select any date
            range to calculate issued quantities, unique job cards, Free Service/Warranty vs
            Chargeable breakdowns, and Engine Oil ACE vs Non ACE totals.
          </p>

          <div className="border-t border-b border-slate-200 py-4 mb-6 space-y-3 text-sm">
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
              <span className="font-semibold text-slate-900 sm:w-32 shrink-0">Issue Report tab</span>
              <span className="text-slate-600">
                Matches Item Code, Job Card No, Issue Date, Issue Type, Qty, Model, and ACE or Non
                ACE status.
              </span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
              <span className="font-semibold text-slate-900 sm:w-32 shrink-0">Item List tab</span>
              <span className="text-slate-600">
                Maps item codes for Engine Oil, Air Filter (Primary &amp; Secondary), Fuel Filter,
                and Oil Filter.
              </span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
              <span className="font-semibold text-slate-900 sm:w-32 shrink-0">Tracked Output</span>
              <span className="text-slate-600">
                Printable declaration table matching the official Nitol Motors Ltd. (Service) sheet
                plus mobile-ready job card lookup.
              </span>
            </div>
          </div>

          {notice && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {notice}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="gsi-material-button w-full sm:w-auto"
            >
              <div className="gsi-material-button-content-wrapper">
                {isSigningIn ? (
                  <Loader2 className="w-4 h-4 animate-spin text-slate-600" aria-hidden="true" />
                ) : (
                  <GoogleIcon />
                )}
                <span className="gsi-material-button-contents">
                  {isSigningIn ? 'Connecting...' : 'Sign in with Google'}
                </span>
              </div>
            </button>
            <p className="text-xs text-slate-500 leading-snug">
              Requests read-only access to Google Sheets. Your data is never modified or stored on
              an external server.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
