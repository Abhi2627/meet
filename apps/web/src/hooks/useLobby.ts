import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';

export interface PendingGuest {
  identity: string;
  name: string;
}

/** Host side: receive join requests, admit or deny. */
export function useLobbyHost(room: string, hostKey: string | undefined, enabled: boolean) {
  const [pending, setPending] = useState<PendingGuest[]>([]);
  const [waitingRoom, setWaitingRoom] = useState<boolean | null>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!enabled || !hostKey) return;
    const socket = io('/lobby', { auth: { room, hostKey } });
    socketRef.current = socket;

    socket.on('lobby:state', (s: { waitingRoom: boolean; pending: PendingGuest[] }) => {
      setWaitingRoom(s.waitingRoom);
      setPending(s.pending);
    });
    socket.on('lobby:request', (g: PendingGuest) =>
      setPending((p) => (p.some((x) => x.identity === g.identity) ? p : [...p, g])),
    );
    socket.on('lobby:withdrawn', ({ identity }: { identity: string }) =>
      setPending((p) => p.filter((x) => x.identity !== identity)),
    );
    socket.on('lobby:resolved', ({ identity }: { identity: string }) =>
      setPending((p) => p.filter((x) => x.identity !== identity)),
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [room, hostKey, enabled]);

  return {
    pending,
    waitingRoom,
    setWaitingRoomState: setWaitingRoom,
    admit: (identity: string) => socketRef.current?.emit('lobby:approve', { identity }),
    deny: (identity: string) => socketRef.current?.emit('lobby:deny', { identity }),
  };
}

/** Guest side: wait in the lobby until the host admits (or denies) us. */
export function useLobbyGuest(
  room: string,
  identity: string,
  name: string,
  active: boolean,
  onApproved: () => void,
  onDenied: () => void,
) {
  useEffect(() => {
    if (!active) return;
    const socket = io('/lobby', { auth: { room, identity, name } });
    socket.on('lobby:approved', onApproved);
    socket.on('lobby:denied', onDenied);
    return () => {
      socket.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, identity, name, active]);
}
