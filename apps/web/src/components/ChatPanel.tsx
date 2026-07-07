import { useEffect, useMemo, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

export interface ChatMessage {
  id: string;
  room: string;
  senderId: string;
  senderName: string;
  body: string;
  replyTo: string | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
}

interface Props {
  room: string;
  identity: string;
  name: string;
  hostKey?: string;
  isHost: boolean;
}

export default function ChatPanel({ room, identity, name, hostKey, isHost }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const socket = io('/chat', { auth: { room, identity, name, hostKey } });
    socketRef.current = socket;

    socket.on('chat:history', (history: ChatMessage[]) => setMessages(history));
    socket.on('chat:new', (msg: ChatMessage) => setMessages((m) => [...m, msg]));
    socket.on('chat:updated', (msg: ChatMessage) =>
      setMessages((m) => m.map((x) => (x.id === msg.id ? msg : x))),
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [room, identity, name, hostKey]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  function submit() {
    const body = draft.trim();
    if (!body) return;
    if (editing) {
      socketRef.current?.emit('chat:edit', { id: editing.id, body });
      setEditing(null);
    } else {
      socketRef.current?.emit('chat:send', { body, replyTo: replyTo?.id });
      setReplyTo(null);
    }
    setDraft('');
  }

  function remove(id: string) {
    socketRef.current?.emit('chat:delete', { id });
  }

  function startEdit(msg: ChatMessage) {
    setEditing(msg);
    setReplyTo(null);
    setDraft(msg.body);
  }

  return (
    <div className="chat-panel">
      <div className="panel-title">Chat</div>
      <div className="chat-messages">
        {messages.map((m) => {
          const mine = m.senderId === identity;
          const quoted = m.replyTo ? byId.get(m.replyTo) : null;
          return (
            <div key={m.id} className={`chat-msg ${mine ? 'mine' : ''}`}>
              <div className="chat-meta">
                <span className="chat-sender">{mine ? 'You' : m.senderName}</span>
                <span className="chat-time">
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                {m.editedAt && !m.deleted && <span className="chat-flag">edited</span>}
              </div>
              {quoted && !m.deleted && (
                <div className="chat-quote">
                  {quoted.deleted ? 'Message deleted' : `${quoted.senderName}: ${quoted.body.slice(0, 80)}`}
                </div>
              )}
              {m.deleted ? (
                <div className="chat-body deleted">Message deleted</div>
              ) : (
                <div className="chat-body">{m.body}</div>
              )}
              {!m.deleted && (
                <div className="chat-actions">
                  <button onClick={() => { setReplyTo(m); setEditing(null); }}>Reply</button>
                  {mine && <button onClick={() => startEdit(m)}>Edit</button>}
                  {(mine || isHost) && <button onClick={() => remove(m.id)}>Delete</button>}
                </div>
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {(replyTo || editing) && (
        <div className="chat-context">
          {editing ? 'Editing message' : `Replying to ${replyTo!.senderName}`}
          <button onClick={() => { setReplyTo(null); setEditing(null); setDraft(''); }}>✕</button>
        </div>
      )}

      <div className="chat-input">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="Message…"
          maxLength={4000}
        />
        <button onClick={submit}>{editing ? 'Save' : 'Send'}</button>
      </div>
    </div>
  );
}
