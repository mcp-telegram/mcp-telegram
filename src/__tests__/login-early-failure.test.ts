import assert from "node:assert";
import { describe, it } from "node:test";
import { registerAuthTools } from "../tools/auth.js";

describe("telegram-login when the login fails before a QR code", () => {
  it("keeps the old error text and adds the reason, without waiting out the QR timeout", async () => {
    const handlers = new Map<string, () => Promise<{ content: { text: string }[]; isError?: boolean }>>();
    const telegram = {
      startQrLogin: async () => ({ success: false, message: "QR login failed: TIMEOUT" }),
    };
    registerAuthTools(
      { registerTool: (name: string, _def: unknown, fn: never) => handlers.set(name, fn) } as never,
      telegram as never,
    );
    const started = Date.now();
    const res = await handlers.get("telegram-login")?.();
    assert.strictEqual(res?.content[0].text, "Error: Failed to generate QR code - QR login failed: TIMEOUT");
    assert.ok(Date.now() - started < 5000);
  });
});
