import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  encodeMessage,
  type IpcLoginDone,
  type IpcMessage,
  type McpServerInternal,
  parseMessages,
} from "./ipc-protocol.js";
import { socketPath } from "./lock.js";
import { TelegramService } from "./telegram-client.js";
import { registerTools } from "./tools/index.js";

const CONNECT_TIMEOUT_MS = 5_000;
const IPC_CALL_TIMEOUT_MS = 30_000;
const LOGIN_FLOW_TIMEOUT_MS = 360_000; // 6 min — QR has ~5 min server-side window
const MAX_RECONNECT_ATTEMPTS = 5;

type PendingCall = { resolve: (r: unknown) => void; reject: (e: Error) => void };
type PendingLogin = {
  onQr: (url: string) => void;
  resolve: (done: IpcLoginDone) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export interface IpcClientOptions {
  connectTimeoutMs?: number;
  callTimeoutMs?: number;
  loginTimeoutMs?: number;
  connectFn?: (path: string) => Socket;
}

/** Thin IPC proxy: forwards tool calls to the master process over Unix socket */
export class IpcClient {
  private socket: Socket | null = null;
  private pending = new Map<string, PendingCall>();
  private pendingLogins = new Map<string, PendingLogin>();
  private buf = "";
  private connected = false;
  private destroyed = false;
  private onDisconnect?: () => void;
  private readonly connectTimeoutMs: number;
  private readonly callTimeoutMs: number;
  private readonly loginTimeoutMs: number;
  private readonly connectFn: (path: string) => Socket;

  constructor(opts: IpcClientOptions = {}) {
    this.connectTimeoutMs = opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    this.callTimeoutMs = opts.callTimeoutMs ?? IPC_CALL_TIMEOUT_MS;
    this.loginTimeoutMs = opts.loginTimeoutMs ?? LOGIN_FLOW_TIMEOUT_MS;
    this.connectFn = opts.connectFn ?? connect;
  }

  /** Register a callback fired when the peer socket closes unexpectedly.
   * Call this AFTER a successful connect() so aborted connection attempts don't fire it. */
  setOnDisconnect(cb: () => void): void {
    this.onDisconnect = cb;
  }

  async connect(): Promise<boolean> {
    return new Promise((resolve) => {
      const sock = socketPath();
      const s = this.connectFn(sock);

      // One-shot connect timeout — cleared immediately on connect (HIGH-3)
      const connectTimer = setTimeout(() => {
        s.destroy();
        resolve(false);
      }, this.connectTimeoutMs);

      const onConnect = () => {
        clearTimeout(connectTimer);
        this.socket = s;
        this.connected = true;
        s.removeListener("error", onError);

        s.on("data", (chunk) => {
          this.buf += chunk.toString("utf-8");
          const { messages, remaining } = parseMessages(this.buf);
          this.buf = remaining;
          for (const msg of messages) this.routeMessage(msg);
        });

        s.on("close", () => {
          this.connected = false;
          for (const [, p] of this.pending) p.reject(new Error("IPC connection closed"));
          this.pending.clear();
          for (const [, l] of this.pendingLogins) {
            clearTimeout(l.timer);
            l.reject(new Error("IPC connection closed"));
          }
          this.pendingLogins.clear();
          if (!this.destroyed) this.onDisconnect?.();
        });

        // Post-connect errors (EPIPE, ECONNRESET) land here. Silent drop keeps the
        // process alive for the "close" handler above to clean up pending calls.
        // Node requires an error listener on sockets — absence crashes the process.
        s.on("error", () => {});

        resolve(true);
      };

      const onError = () => {
        clearTimeout(connectTimer);
        resolve(false);
      };

      s.once("connect", onConnect);
      s.once("error", onError);
    });
  }

  private routeMessage(msg: IpcMessage): void {
    if (msg.type === "tool_response") {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (msg.error) pending.reject(new Error(msg.error));
      else pending.resolve(msg.result);
      return;
    }
    if (msg.type === "login_qr") {
      const login = this.pendingLogins.get(msg.id);
      login?.onQr(msg.url);
      return;
    }
    if (msg.type === "login_done") {
      const login = this.pendingLogins.get(msg.id);
      if (!login) return;
      clearTimeout(login.timer);
      this.pendingLogins.delete(msg.id);
      login.resolve(msg);
      return;
    }
    // tool / tool_cancel / login_start are client→master only; ignored if received
  }

  isConnected(): boolean {
    return this.connected;
  }

  /**
   * `signal`: the caller cancelled the call or timed out. The master is told, as it is when our own
   * time runs out: it would go on with a call that has probably been repeated, and a message would
   * be sent twice.
   */
  async call(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    if (!this.socket || !this.connected) {
      throw new Error("IPC client not connected");
    }
    if (signal?.aborted) throw new Error(`Call cancelled: ${tool}`);
    const id = randomUUID();
    const socket = this.socket;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await new Promise((resolve, reject) => {
        const giveUp = (why: string) => {
          socket.write(encodeMessage({ type: "tool_cancel", id }));
          reject(new Error(`${why}: ${tool}`));
        };
        timer = setTimeout(() => giveUp("IPC call timeout"), this.callTimeoutMs);
        onAbort = () => giveUp("Call cancelled");
        signal?.addEventListener("abort", onAbort, { once: true });
        this.pending.set(id, { resolve, reject });
        socket.write(encodeMessage({ type: "tool", id, tool, args }));
      });
    } finally {
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
      this.pending.delete(id);
    }
  }

  /** Request QR login flow from master. `onQr` fires for each QR URL frame (refreshes ~every 10s).
   * Only one login can run on the master side at a time — a concurrent call gets an immediate
   * `login_done {success:false}` with "Another QR login is already in progress". */
  async loginFlow(onQr: (url: string) => void): Promise<IpcLoginDone> {
    if (!this.socket || !this.connected) {
      throw new Error("IPC client not connected");
    }
    const id = randomUUID();
    const socket = this.socket;
    return new Promise<IpcLoginDone>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingLogins.delete(id);
        reject(new Error("Login flow timeout"));
      }, this.loginTimeoutMs);
      this.pendingLogins.set(id, { onQr, resolve, reject, timer });
      socket.write(encodeMessage({ type: "login_start", id }));
    });
  }

  destroy() {
    this.destroyed = true;
    for (const [, p] of this.pending) p.reject(new Error("IPC client destroyed"));
    this.pending.clear();
    for (const [, l] of this.pendingLogins) {
      clearTimeout(l.timer);
      l.reject(new Error("IPC client destroyed"));
    }
    this.pendingLogins.clear();
    this.socket?.destroy();
    this.socket = null;
    this.connected = false;
  }
}

/** Exported for tests. */
export function wireIpcProxies(server: McpServerInternal, ipc: IpcClient): void {
  for (const [name, tool] of Object.entries(server._registeredTools)) {
    Object.assign(tool, {
      handler: (...call: unknown[]) => {
        // (args, extra) for a tool with an input schema, (extra) for one without.
        const args = call.length > 1 ? (call[0] as Record<string, unknown>) : {};
        return ipc.call(name, args, (call.at(-1) as { signal?: AbortSignal } | undefined)?.signal);
      },
    });
  }
}

export async function runClient(apiId: number, apiHash: string, version: string): Promise<void> {
  // Try to connect to master with retries — master may still be initializing its socket
  let ipc: IpcClient | null = null;
  for (let attempt = 0; attempt < MAX_RECONNECT_ATTEMPTS; attempt++) {
    const candidate = new IpcClient();
    if (await candidate.connect()) {
      ipc = candidate;
      break;
    }
    if (attempt < MAX_RECONNECT_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, 150 * 2 ** attempt)); // 150ms, 300ms, 600ms, 1200ms
    }
  }

  if (!ipc) {
    // Master acquired lock but socket not ready — this process should not become master
    // (it lost the lock race). Exit with clear message instead of creating two masters (CRITICAL-2)
    console.error("[mcp-telegram] Cannot connect to master process. Try again in a moment.");
    process.exit(1);
  }

  console.error(`[mcp-telegram] Client mode — proxying to master via ${socketPath()}`);

  // Master died → socket closes → nothing to proxy. Exit so parent respawns us against a fresh master.
  // Wire only AFTER successful connect, so retry attempts inside the loop above can't trip it.
  ipc.setOnDisconnect(() => {
    console.error("[mcp-telegram] IPC connection to master closed, exiting");
    process.exit(1);
  });

  // Register all tools for MCP schema; dummy telegram instance is never used for actual calls
  const telegram = new TelegramService(apiId, apiHash);
  const server = new McpServer({ name: "mcp-telegram", version });
  registerTools(server, telegram);

  // Replace all handlers with IPC-forwarding versions
  wireIpcProxies(server as unknown as McpServerInternal, ipc);

  // Parent closed stdio → exit so parent can spawn a fresh instance cleanly
  process.stdin.on("end", () => process.exit(0));

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[mcp-telegram] MCP server running on stdio (client)");
}
