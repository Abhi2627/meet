import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

export interface LiveCaption {
  speakerId: string;
  speakerName: string;
  text: string;
  final: boolean;
}

// Minimal typings for the browser SpeechRecognition API
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((event: any) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: any) => void) | null;
}

function getRecognizer(): SpeechRecognitionLike | null {
  const w = window as any;
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

/**
 * Live captions, phase-1 architecture: each participant transcribes their OWN
 * speech in-browser (free, no API keys) and publishes segments to the captions
 * gateway, which persists finals and fans out to everyone.
 * Later: server-side STT (Deepgram/Whisper) replaces the browser recognizer
 * without changing the socket contract.
 */
export interface ModerationEvent {
  identity: string;
  name: string;
  reason: string;
  severity: 'moderate' | 'severe';
  muted: boolean;
}

export function useCaptions(
  room: string,
  identity: string,
  name: string,
  enabled: boolean,
  onModeration?: (e: ModerationEvent) => void,
  onWarning?: (reason: string) => void,
) {
  const [captions, setCaptions] = useState<Map<string, LiveCaption>>(new Map());
  const [supported, setSupported] = useState(true);
  const socketRef = useRef<Socket | null>(null);
  const modRef = useRef(onModeration);
  const warnRef = useRef(onWarning);
  modRef.current = onModeration;
  warnRef.current = onWarning;

  // Always connected while in the room: captions display is gated by `enabled`,
  // but moderation events must reach everyone regardless of CC state.
  useEffect(() => {
    const socket = io('/captions', { auth: { room, identity, name } });
    socketRef.current = socket;

    socket.on('moderation:action', (e: ModerationEvent) => modRef.current?.(e));
    socket.on('moderation:warning', (e: { reason: string }) => warnRef.current?.(e.reason));

    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    socket.on('caption:live', (c: LiveCaption) => {
      setCaptions((prev) => new Map(prev).set(c.speakerId, c));
      // Captions fade out a few seconds after the last update from a speaker
      clearTimeout(timers.get(c.speakerId));
      timers.set(
        c.speakerId,
        setTimeout(() => {
          setCaptions((prev) => {
            const next = new Map(prev);
            next.delete(c.speakerId);
            return next;
          });
        }, c.final ? 4000 : 8000),
      );
    });

    return () => {
      timers.forEach(clearTimeout);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [room, identity, name]);

  // Clear stale caption bubbles when CC is toggled off
  useEffect(() => {
    if (!enabled) setCaptions(new Map());
  }, [enabled]);

  // Transcribe own speech
  useEffect(() => {
    if (!enabled) return;
    const rec = getRecognizer();
    if (!rec) {
      setSupported(false);
      return;
    }
    let stopped = false;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';

    rec.onresult = (event: any) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript?.trim();
        if (!text) continue;
        socketRef.current?.emit(result.isFinal ? 'caption:final' : 'caption:interim', { text });
      }
    };
    // Chrome stops recognition periodically — restart while enabled
    rec.onend = () => {
      if (!stopped) {
        try {
          rec.start();
        } catch {
          /* already started */
        }
      }
    };
    rec.onerror = () => undefined;

    try {
      rec.start();
    } catch {
      /* ignore double-start */
    }

    return () => {
      stopped = true;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        /* noop */
      }
    };
  }, [room, identity, name, enabled]);

  return { captions: [...captions.values()], supported };
}
