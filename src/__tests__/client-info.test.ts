import assert from "node:assert";
import { afterEach, describe, it } from "node:test";
import { TelegramClient } from "teleproto";
import { Api } from "teleproto/tl/index.js";
import { resolveClientInfo, TelegramService } from "../telegram-client.js";
import { VERSION } from "../version.js";

const ENV_KEYS = ["TELEGRAM_DEVICE_MODEL", "TELEGRAM_APP_VERSION", "TELEGRAM_SYSTEM_VERSION"] as const;

describe("resolveClientInfo", () => {
  const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("names the device after the package instead of GramJS's 'Linux 1.0'", () => {
    for (const k of ENV_KEYS) delete process.env[k];
    assert.deepEqual(resolveClientInfo(), { deviceModel: "mcp-telegram", appVersion: VERSION });
  });

  it("takes environment overrides, and an explicit option wins over them", () => {
    process.env.TELEGRAM_DEVICE_MODEL = "Env Device";
    process.env.TELEGRAM_APP_VERSION = "9.9";
    process.env.TELEGRAM_SYSTEM_VERSION = "env-os";
    assert.deepEqual(resolveClientInfo(), { deviceModel: "Env Device", appVersion: "9.9", systemVersion: "env-os" });
    assert.deepEqual(resolveClientInfo({ deviceModel: "Chatroost", appVersion: "2.68.5" }), {
      deviceModel: "Chatroost",
      appVersion: "2.68.5",
      systemVersion: "env-os",
    });
  });

  it("ignores blank values", () => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.TELEGRAM_DEVICE_MODEL = "  ";
    assert.deepEqual(resolveClientInfo({ appVersion: "" }), { deviceModel: "mcp-telegram", appVersion: VERSION });
  });
});

describe("TelegramService sends its client info to Telegram", () => {
  it("builds the GramJS client with the configured device model and version", async () => {
    const proto = TelegramClient.prototype as unknown as {
      connect: () => Promise<void>;
      getMe: () => Promise<unknown>;
    };
    const original = { connect: proto.connect, getMe: proto.getMe };
    // no network: the test only inspects what the client would send in InitConnection
    proto.connect = async () => {};
    proto.getMe = async () => new Api.User({ id: 1 as never });
    try {
      const service = new TelegramService(1, "hash", {
        sessionPath: "/nonexistent/session",
        clientInfo: { deviceModel: "Chatroost", appVersion: "2.68.5" },
      });
      service.setSessionString("1AgAOMTQ5LjE1NC4xNjcuNTEBu6nTFtest");
      await service.connect();
      const init = (service.getClient() as unknown as { _initRequest: Api.InitConnection })._initRequest;
      assert.equal(init.deviceModel, "Chatroost");
      assert.equal(init.appVersion, "2.68.5");
    } finally {
      proto.connect = original.connect;
      proto.getMe = original.getMe;
    }
  });
});
