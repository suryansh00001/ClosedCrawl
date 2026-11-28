export interface RealtimeSocket {
  readyState: number;
  send(data: string): void;
}

export type BroadcastEvent =
  | { type: "session.updated"; workspaceId: string; payload: unknown }
  | { type: "session.event"; workspaceId: string; sessionId: string; payload: unknown }
  | { type: "session.comment"; workspaceId: string; sessionId: string; payload: unknown }
  | { type: "board.message"; workspaceId: string; channelSlug: string; payload: unknown }
  | { type: "memory.updated"; workspaceId: string; payload: unknown };

interface ClientEntry {
  socket: RealtimeSocket;
  workspaceId: string;
  userId: string;
}

export class WorkspaceBroadcaster {
  private readonly clients = new Set<ClientEntry>();

  addClient(entry: ClientEntry): () => void {
    this.clients.add(entry);
    return () => {
      this.clients.delete(entry);
    };
  }

  broadcast(event: BroadcastEvent): void {
    const serialized = JSON.stringify(event);
    for (const client of this.clients) {
      if (client.workspaceId !== event.workspaceId) continue;
      if (client.socket.readyState === 1) {
        client.socket.send(serialized);
      }
    }
  }

  connectedCount(workspaceId?: string): number {
    if (!workspaceId) return this.clients.size;
    let count = 0;
    for (const c of this.clients) {
      if (c.workspaceId === workspaceId) count += 1;
    }
    return count;
  }
}
