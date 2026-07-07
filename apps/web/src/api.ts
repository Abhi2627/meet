export interface JoinInfo {
  serverUrl: string;
  token: string;
  room: string;
  identity: string;
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    // Only send the JSON header when there is a body — an empty body with
    // this content-type is rejected by the server's body parser.
    ...(body
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message ?? `Request failed: ${res.status}`);
  }
  return res.json();
}

export const api = {
  createRoom: () => post<{ room: string }>('/api/meetings'),
  join: (room: string, identity: string, name?: string) =>
    post<JoinInfo>('/api/meetings/join', { room, identity, name }),
};
