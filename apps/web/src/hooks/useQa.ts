import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

export type QuestionStatus = 'open' | 'ai_answered' | 'escalated' | 'host_answered' | 'duplicate';

export interface Question {
  id: string;
  room: string;
  askerId: string;
  askerName: string;
  text: string;
  status: QuestionStatus;
  answer: string | null;
  answerSource: 'ai' | 'host' | null;
  duplicateOf: string | null;
  askCount: number;
  createdAt: string;
  answeredAt: string | null;
}

export function useQa(room: string, identity: string, name: string, hostKey?: string) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    const socket = io('/qa', { auth: { room, identity, name, hostKey } });
    socketRef.current = socket;

    socket.on('qa:history', (h: Question[]) => setQuestions(h));
    socket.on('qa:update', (q: Question) =>
      setQuestions((prev) => {
        const i = prev.findIndex((x) => x.id === q.id);
        if (i === -1) return [...prev, q];
        const next = [...prev];
        next[i] = q;
        return next;
      }),
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [room, identity, name, hostKey]);

  return {
    questions,
    ask: (text: string) => socketRef.current?.emit('qa:ask', { text }),
    hostAnswer: (id: string, answer: string) =>
      socketRef.current?.emit('qa:hostAnswer', { id, answer }),
  };
}
