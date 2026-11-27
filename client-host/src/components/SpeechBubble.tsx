export function SpeechBubble({ text, leaving }: { text: string; leaving: boolean }) {
  return (
    <div
      className={`speech-bubble relative max-w-xs rounded-2xl border-3 border-black bg-cream px-4 py-3 font-body text-base font-bold text-wood-dark shadow-chunky-sm ${
        leaving ? 'speech-bubble-leaving' : ''
      }`}
      role="status"
    >
      {text}
      <span className="absolute -bottom-2.5 left-8 h-4 w-4 rotate-45 border-b-3 border-r-3 border-black bg-cream" />
    </div>
  );
}
