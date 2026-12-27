import { MessageCircle } from 'lucide-react';

const CHAT_URL = 'https://ais-pre-eikl65mhkujvp4w3d4juva-742884790952.asia-northeast1.run.app/chat';

export function FloatingChatWidget() {
  return (
    <a
      href={CHAT_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Open PTS Chat in a new tab"
      title="Open PTS Chat"
      className="no-print print:hidden fixed bottom-14 right-4 sm:bottom-8 sm:right-6 z-40 inline-flex items-center justify-center w-14 h-14 rounded-full bg-[#1e40af] hover:bg-[#1e3a8a] active:scale-95 text-white shadow-lg transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#1e40af]"
    >
      <MessageCircle className="w-6 h-6" aria-hidden="true" />
    </a>
  );
}
