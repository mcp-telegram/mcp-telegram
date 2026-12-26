import { StringDecoder } from "node:string_decoder";

/** MCP SDK internal tool registry — field name "handler" confirmed in SDK v1.29.0 */
export type McpRegisteredTool = {
  handler: (args: Record<string, unknown>, extra: Record<string, unknown>) => Promise<unknown>;
};
export interface McpServerInternal {
  _registeredTools: Record<string, McpRegisteredTool>;
}

/** Client → Master: invoke MCP tool */
export interface IpcToolRequest {
  type: "tool";
  id: string;
  tool: string;
  args: Record<string, unknown>;
}

/**
 * Client → Master: the caller gave up on this tool call. There is no reply. A master older than
 * this message ignores it.
 */
export interface IpcToolCancel {
  type: "tool_cancel";
  id: string;
}

/** Master → Client: tool result */
export interface IpcToolResponse {
  type: "tool_response";
  id: string;
  result?: unknown;
  error?: string;
}

/** Client → Master: begin QR login flow */
export interface IpcLoginStart {
  type: "login_start";
  id: string;
}

/** Master → Client: QR code URL to display (may fire multiple times as URL refreshes) */
export interface IpcLoginQr {
  type: "login_qr";
  id: string;
  url: string;
}

/** Master → Client: QR login finished */
export interface IpcLoginDone {
  type: "login_done";
  id: string;
  success: boolean;
  username?: string;
  error?: string;
}

export type IpcMessage = IpcToolRequest | IpcToolCancel | IpcToolResponse | IpcLoginStart | IpcLoginQr | IpcLoginDone;

/** Encode a message as newline-delimited JSON */
export function encodeMessage(msg: IpcMessage): string {
  return `${JSON.stringify(msg)}\n`;
}

/** Parse newline-delimited JSON messages from a buffer, returns parsed messages + leftover */
export function parseMessages(buf: string): { messages: IpcMessage[]; remaining: string } {
  const lines = buf.split("\n");
  const remaining = lines.pop() ?? "";
  const messages: IpcMessage[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<IpcMessage>;
      if (isIpcMessage(parsed)) messages.push(parsed);
    } catch {
      // Skip malformed lines
    }
  }
  return { messages, remaining };
}

/**
 * Reads the messages of one connection from its chunks. A chunk may end in the middle of a message,
 * and in the middle of a character too, so the decoder is kept from chunk to chunk.
 */
export function createMessageReader(): (chunk: Buffer | string) => IpcMessage[] {
  const decoder = new StringDecoder("utf8");
  let buf = "";
  return (chunk) => {
    const { messages, remaining } = parseMessages(buf + decoder.write(chunk));
    buf = remaining;
    return messages;
  };
}

function isIpcMessage(m: Partial<IpcMessage>): m is IpcMessage {
  if (!m || typeof m !== "object" || typeof m.type !== "string" || typeof m.id !== "string") return false;
  return (
    m.type === "tool" ||
    m.type === "tool_cancel" ||
    m.type === "tool_response" ||
    m.type === "login_start" ||
    m.type === "login_qr" ||
    m.type === "login_done"
  );
}
