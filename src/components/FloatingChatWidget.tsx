import { useState } from 'react';
import { ExternalLink, Maximize2, MessageCircle, Minimize2, X } from 'lucide-react';

const CHAT_URL = 'https://tataspareparts.onrender.com/chat';

export function FloatingChatWidget() {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="no-print print:hidden">
      {open && (
        <div
          role="dialog"
          aria-label="PTS Chat"
          className={`fixed z-50 bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden transition-all ${
            expanded
              ? 'inset-3 sm:inset-6'
              : 'bottom-32 right-4 sm:bottom-26 sm:right-6 w-[calc(100vw-2rem)] sm:w-[400px] h-[min(560px,calc(100vh-10rem))]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#1e40af] text-white shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-sm font-semibold leading-tight truncate">PTS Chat</div>
                <div className="text-[11px] text-blue-100 leading-tight truncate">
                  tataspareparts.onrender.com/chat
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                aria-label={expanded ? 'Shrink chat window' : 'Expand chat window'}
                title={expanded ? 'Shrink' : 'Expand'}
                className="p-1.5 rounded-lg hover:bg-white/15 transition-colors cursor-pointer"
              >
                {expanded ? (
                  <Minimize2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              <a
                href={CHAT_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open chat in a new tab"
                title="Open in new tab"
                className="p-1.5 rounded-lg hover:bg-white/15 transition-colors"
              >
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
              </a>

              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setExpanded(false);
                }}
                aria-label="Close chat"
                title="Close"
                className="p-1.5 rounded-lg hover:bg-white/15 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <iframe
            src={CHAT_URL}
            title="PTS Chat"
            className="flex-1 w-full bg-white border-0"
            allow="clipboard-write; microphone"
          />

          <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-2 text-[11px] text-slate-500 shrink-0">
            <span>Prefer a full browser tab?</span>
            <a
              href={CHAT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-[#1e40af] hover:text-[#1e3a8a] hover:underline whitespace-nowrap"
            >
              Open in new tab
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={open ? 'Close PTS Chat' : 'Open PTS Chat'}
        aria-expanded={open}
        title={open ? 'Close PTS Chat' : 'Open PTS Chat'}
        className="fixed bottom-14 right-4 sm:bottom-8 sm:right-6 z-40 inline-flex items-center justify-center w-14 h-14 rounded-full bg-[#1e40af] hover:bg-[#1e3a8a] active:scale-95 text-white shadow-lg transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#1e40af] cursor-pointer"
      >
        {open ? (
          <X className="w-6 h-6" aria-hidden="true" />
        ) : (
          <MessageCircle className="w-6 h-6" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
