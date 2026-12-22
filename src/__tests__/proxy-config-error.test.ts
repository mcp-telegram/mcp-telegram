import assert from "node:assert";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AuthKey } from "teleproto/crypto/AuthKey.js";
import { StringSession } from "teleproto/sessions/index.js";
import { TelegramService } from "../telegram-client.js";

/**
 * teleproto validates an MTProxy secret when the client is constructed, not inside connect()
 * as GramJS did. A bad TELEGRAM_PROXY_SECRET must surface as a normal failure: before the
 * fix connect() rejected and startQrLogin() returned a rejected promise that telegram-login
 * only handled after its QR wait, an unhandled rejection that could stop the process.
 */
const KEYS = ["TELEGRAM_PROXY_IP", "TELEGRAM_PROXY_PORT", "TELEGRAM_PROXY_SECRET"] as const;
const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.TELEGRAM_PROXY_IP = "127.0.0.1";
  process.env.TELEGRAM_PROXY_PORT = "5";
  process.env.TELEGRAM_PROXY_SECRET = "abcdef";
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("invalid MTProxy secret", () => {
  it("connect() returns false and records the reason", async () => {
    const session = new StringSession("");
    session.setDC(2, "149.154.167.51", 443);
    const key = new AuthKey();
    await key.setKey(randomBytes(256));
    session.setAuthKey(key);
    const service = new TelegramService(1, "hash");
    (service as unknown as { sessionString: string }).sessionString = session.save();
    assert.strictEqual(await service.connect(), false);
    assert.match(service.lastError, /Connection error: .*secret/i);
  });

  it("startQrLogin() resolves with a failure instead of rejecting", async () => {
    const service = new TelegramService(1, "hash");
    const result = await service.startQrLogin(() => {});
    assert.strictEqual(result.success, false);
    assert.match(result.message, /QR login failed: .*secret/i);
  });
});
