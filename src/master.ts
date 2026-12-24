import { createServer, type Server, type Socket } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { GlobalLock } from "./global-lock.js";
import {
  encodeMessage,
  type IpcLoginStart,
  type IpcMessage,
  type IpcToolRequest,
  type IpcToolResponse,
  type McpServerInternal,
  parseMessages,
} from "./ipc-protocol.js";
import { releaseLock, releaseSocket, socketPath } from "./lock.js";
import { TelegramService } from "./telegram-client.js";
import { registerTools } from "./tools/index.js";

// Ceiling for a single tool call inside the master. Must stay just under the client's
// IPC_CALL_TIMEOUT_MS (30s, src/client.ts): past that the caller has already given up, so
// nothing is lost by abandoning the call — but without this the master stays wedged. A call
// issued on a dead MTProto client never settles, and because handleToolRequest holds
// globalLock for its whole duration, one stuck call blocks every tool call from every
// connected client, not just its own (issue #71).
const TOOL_CALL_TIMEOUT_MS = 28_000;

// Share of that ceiling after which a handler's `signal` aborts: a tool that watches it can clean
// up and answer by itself, before the call is abandoned and the connection marked unhealthy.
// Counted from the arrival of the request: the caller's own 30s include the time spent in a queue.
const TOOL_SIGNAL_SHARE = 0.9;

let cleanedUp = false;

function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  // Sync unlink only — process.exit handlers cannot await async server.close(),
  // and unlinking the socket file is sufficient to release the listening address.
  releaseLock();
  releaseSocket();
}

process.on("exit", cleanup);

// Serializes tool calls with QR login — login holds the lock for up to minutes,
// tool calls queue behind it. Prevents tool calls from running against a stale
// Telegram client mid-relogin.
const globalLock = new GlobalLock();

// Only one concurrent QR login — second call sees this set and returns error
// instead of invalidating the just-adopted session.
type ActiveLogin = { socket: Socket; abort: AbortController };
let activeLogin: ActiveLogin | null = null;

/**
 * Resolve to the handler's result, or reject once `ms` elapses.
 *
 * The underlying promise is left running — it cannot be cancelled — but it no longer holds
 * globalLock or the client's response, so the daemon keeps serving. The timer is unref'd so
 * a pending timeout never keeps the process alive on shutdown.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Tool call timed out after ${ms}ms: ${label}`)), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export interface HandleClientOptions {
  /** Override the per-call ceiling. Exists so tests can exercise the timeout path without
   *  waiting out the 28s production budget; production callers use the default. */
  toolCallTimeoutMs?: number;
}

export function handleClient(
  socket: Socket,
  mcpServer: McpServerInternal,
  telegram: TelegramService,
  opts: HandleClientOptions = {},
) {
  const toolCallTimeoutMs = opts.toolCallTimeoutMs ?? TOOL_CALL_TIMEOUT_MS;
  let buf = "";
  let processing = false;
  const queue: Array<{ msg: IpcMessage; signal: AbortSignal; cancelled: AbortSignal }> = [];
  // Tool calls of this client that are queued or running, by request id.
  const calls = new Map<string, AbortController>();

  // Per-socket FIFO: messages from one client execute in arrival order.
  // Parallelism across DIFFERENT clients is enforced by globalLock (acquired per handler),
  // not here — a tool call from client A can proceed while client B is in login flow.
  async function drainQueue() {
    if (processing) return;
    processing = true;
    while (queue.length > 0) {
      const next = queue.shift();
      if (!next) break;
      const { msg, signal, cancelled } = next;
      if (msg.type === "tool") {
        await handleToolRequest(socket, msg, mcpServer, telegram, { signal, cancelled }, toolCallTimeoutMs);
        calls.delete(msg.id);
      } else if (msg.type === "login_start") {
        await handleLoginStart(socket, msg, telegram);
      }
      // Responses and QR frames are master→client only — client-side messages ignored here
    }
    processing = false;
  }

  socket.on("data", (chunk) => {
    buf += chunk.toString("utf-8");
    const { messages, remaining } = parseMessages(buf);
    buf = remaining;
    const signalMs = Math.floor(toolCallTimeoutMs * TOOL_SIGNAL_SHARE);
    for (const msg of messages) {
      if (msg.type === "tool_cancel") {
        // At once, not in turn: the call it cancels is ahead of it in the queue.
        calls.get(msg.id)?.abort();
        continue;
      }
      const cancel = new AbortController();
      if (msg.type === "tool") calls.set(msg.id, cancel);
      const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(signalMs)]);
      queue.push({ msg, signal, cancelled: cancel.signal });
    }
    drainQueue();
  });

  // If this socket owned an in-progress QR login, abort it so globalLock
  // releases and tool calls from other clients aren't blocked for minutes.
  socket.on("close", () => {
    // Nobody is waiting for these answers any more, and the same calls may come from a new window.
    for (const cancel of calls.values()) cancel.abort();
    if (activeLogin && activeLogin.socket === socket) {
      activeLogin.abort.abort();
    }
  });

  // Node requires an error listener on sockets. EPIPE/ECONNRESET happen when the peer
  // disappears mid-write; log for diagnostics but don't crash the master.
  socket.on("error", (err) => {
    console.error("[mcp-telegram] IPC socket error:", err.message);
  });
}

function send(socket: Socket, msg: IpcMessage): void {
  if (!socket.destroyed) socket.write(encodeMessage(msg));
}

/** The lock, or undefined when `cancelled` comes first: the turn is then passed on when it comes. */
async function acquireLock(cancelled: AbortSignal): Promise<(() => void) | undefined> {
  if (cancelled.aborted) return undefined;
  const lock = globalLock.acquire();
  let onAbort = () => {};
  const aborted = new Promise<undefined>((resolve) => {
    onAbort = () => resolve(undefined);
    cancelled.addEventListener("abort", onAbort, { once: true });
  });
  const unlock = await Promise.race([lock, aborted]);
  cancelled.removeEventListener("abort", onAbort);
  if (!unlock || cancelled.aborted) {
    void lock.then((release) => release());
    return undefined;
  }
  return unlock;
}

async function handleToolRequest(
  socket: Socket,
  req: IpcToolRequest,
  mcpServer: McpServerInternal,
  telegram: TelegramService,
  { signal, cancelled }: { signal: AbortSignal; cancelled: AbortSignal },
  timeoutMs: number = TOOL_CALL_TIMEOUT_MS,
) {
  const tool = mcpServer._registeredTools[req.tool];
  const response: IpcToolResponse = { type: "tool_response", id: req.id };

  if (!tool) {
    response.error = `Unknown tool: ${req.tool}`;
  } else {
    // telegram-logout must cancel an in-progress QR login instead of queueing behind it
    // for up to 5 minutes. Aborting releases the globalLock held by handleLoginStart.
    if (req.tool === "telegram-logout" && activeLogin && !cancelled.aborted) {
      activeLogin.abort.abort();
    }
    // Given up on while it waited in the queue or behind a login: it has probably been repeated.
    // Not `signal`: a call that merely waited long may still be answered in time.
    const unlock = await acquireLock(cancelled);
    if (!unlock) {
      send(socket, { ...response, error: "The call was cancelled before it started. Nothing was done." });
      return;
    }
    try {
      response.result = await withTimeout(tool.handler(req.args ?? {}, { signal }), timeoutMs, req.tool);
    } catch (err) {
      response.error = err instanceof Error ? err.message : String(err);
      // A call that burns the whole budget is the signature of a dead MTProto transport that
      // our cached `connected` flag still reports as live. Flag it so the NEXT call
      // revalidates and reconnects, instead of every subsequent call hanging the same way.
      if (err instanceof Error && err.message.startsWith("Tool call timed out")) {
        console.error(`[mcp-telegram] ${err.message} — marking Telegram connection unhealthy`);
        telegram.markUnhealthy(`tool call timed out: ${req.tool}`);
      }
    } finally {
      unlock();
    }
  }

  send(socket, response);
}

async function handleLoginStart(socket: Socket, req: IpcLoginStart, telegram: TelegramService) {
  const fail = (error: string) => send(socket, { type: "login_done", id: req.id, success: false, error });

  if (activeLogin) {
    fail("Another QR login is already in progress");
    return;
  }

  const abort = new AbortController();
  activeLogin = { socket, abort };
  const unlock = await globalLock.acquire();
  try {
    const result = await telegram.startQrLogin(
      () => {},
      (url) => send(socket, { type: "login_qr", id: req.id, url }),
      abort.signal,
    );

    if (result.success) {
      const me = await telegram.getMe();
      send(socket, { type: "login_done", id: req.id, success: true, username: me.username ?? undefined });
    } else {
      fail(result.message);
    }
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  } finally {
    activeLogin = null;
    unlock();
  }
}

export interface OwnerHandle {
  server: McpServer;
  srv: Server;
  gracefulExit: () => Promise<void>;
}

/**
 * Bootstrap the connection owner shared by master (stdio) and serve (daemon) modes:
 * build the tool registry, listen on the IPC socket, install a graceful shutdown that
 * disconnects Telegram, and auto-connect the single client. No stdio is attached here —
 * the caller decides whether to also serve a stdio MCP session (master) or not (serve).
 */
export async function startOwner(
  telegram: TelegramService,
  version: string,
  opts: { label?: string } = {},
): Promise<OwnerHandle> {
  const label = opts.label ?? "mcp-telegram";

  const server = new McpServer({ name: "mcp-telegram", version });
  registerTools(server, telegram);
  const mcpServer = server as unknown as McpServerInternal;

  // Remove a stale socket file from a previous crash before attempting to listen.
  releaseSocket();

  const sock = socketPath();
  const srv = createServer((socket) => {
    console.error(`[${label}] client connected`);
    socket.on("close", () => console.error(`[${label}] client disconnected`));
    handleClient(socket, mcpServer, telegram);
  });

  await new Promise<void>((resolve, reject) => {
    srv.listen(sock, resolve);
    srv.once("error", reject);
  });

  const { chmod } = await import("node:fs/promises");
  try {
    await chmod(sock, 0o600);
  } catch {
    // Best-effort hardening of the IPC endpoint. Expected to fail on win32, where `sock` is
    // a named pipe rather than a file (see socketPath()); the pipe's default DACL already
    // restricts it to the creating user's session. Also fails on filesystems without POSIX
    // modes. Neither case is worth refusing to serve over.
  }

  console.error(`[${label}] IPC socket ready: ${sock}`);

  let shuttingDown = false;
  const gracefulExit = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`[${label}] Shutting down, disconnecting from Telegram...`);
    try {
      await telegram.disconnect();
    } catch (err) {
      console.error(`[${label}] Disconnect error:`, err);
    }
    process.exit(0);
  };

  process.on("SIGINT", gracefulExit);
  process.on("SIGTERM", gracefulExit);

  // Auto-connect with saved session — catch to avoid unhandled rejection.
  telegram
    .loadSession()
    .then(async () => {
      if (await telegram.connect()) {
        const me = await telegram.getMe();
        console.error(`[${label}] connected as @${me.username}`);
      } else if (telegram.lastError) {
        console.error(`[${label}] ${telegram.lastError}`);
      }
    })
    .catch((err: unknown) => {
      console.error(`[${label}] Auto-connect failed:`, err);
    });

  return { server, srv, gracefulExit };
}

export async function runMaster(apiId: number, apiHash: string, version: string): Promise<void> {
  const telegram = new TelegramService(apiId, apiHash);
  const { server, gracefulExit } = await startOwner(telegram, version, { label: "mcp-telegram (master)" });

  // Parent (Claude Code / MCP client) can close stdio without sending a signal.
  // Without this, the process keeps running as an orphan with a live Telegram connection,
  // blocking auth_key from being reused — causes AUTH_KEY_DUPLICATED on next start.
  process.stdin.on("end", gracefulExit);

  // Master also serves the launching window directly over stdio.
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[mcp-telegram] MCP server running on stdio (master)");
}
