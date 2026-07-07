import type { LiveCaption } from '../hooks/useCaptions';

interface Props {
  captions: LiveCaption[];
  supported: boolean;
}

export default function CaptionsOverlay({ captions, supported }: Props) {
  if (!supported) {
    return (
      <div className="captions-overlay">
        <div className="caption-line unsupported">
          Captions aren't supported in this browser (try Chrome). You can still see others' captions.
        </div>
      </div>
    );
  }
  if (captions.length === 0) return null;
  return (
    <div className="captions-overlay">
      {captions.slice(-3).map((c) => (
        <div key={c.speakerId} className={`caption-line ${c.final ? 'final' : ''}`}>
          <strong>{c.speakerName}:</strong> {c.text}
        </div>
      ))}
    </div>
  );
}
