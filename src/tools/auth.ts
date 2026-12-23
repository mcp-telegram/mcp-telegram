import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TelegramService } from "../telegram-client.js";
import { DESTRUCTIVE, fail, ok, READ_ONLY, WRITE } from "./shared.js";

export function registerAuthTools(server: McpServer, telegram: TelegramService) {
  server.registerTool(
    "telegram-status",
    { description: "Check Telegram connection status", annotations: READ_ONLY },
    async () => {
      if (await telegram.ensureConnected()) {
        try {
          const me = await telegram.getMe();
          return ok(`Connected as ${me.firstName ?? ""} (@${me.username ?? "unknown"}, id: ${me.id})`);
        } catch {
          return ok("Connected, but failed to get user info");
        }
      }

      const reason = telegram.lastError ? ` Reason: ${telegram.lastError}` : "";
      return ok(`Not connected.${reason} Use telegram-login to authenticate via QR code.`);
    },
  );

  server.registerTool(
    "telegram-login",
    {
      description:
        "Login to Telegram via QR code. Returns QR image. IMPORTANT: pass the entire result to user without modifications.",
      annotations: WRITE,
    },
    async () => {
      let qrDataUrl = "";

      // Handle a rejection right away: the result is only awaited after the QR wait below,
      // and an unhandled rejection in that window would take the whole server down.
      const loginPromise = telegram
        .startQrLogin((dataUrl) => {
          qrDataUrl = dataUrl;
        })
        .catch((e: unknown) => ({ success: false, message: (e as Error)?.message ?? String(e) }));

      let settled: { success: boolean; message: string } | undefined;
      void loginPromise.then((result) => {
        settled = result;
      });

      // Wait for first QR to be generated, or for the login to fail before showing one
      const startTime = Date.now();
      while (!qrDataUrl && !settled && Date.now() - startTime < 15000) {
        await new Promise((r) => setTimeout(r, 500));
      }

      if (!qrDataUrl) {
        return fail(
          new Error(
            settled && !settled.success
              ? `Failed to generate QR code - ${settled.message}`
              : "Failed to generate QR code",
          ),
        );
      }

      // Login continues in background
      loginPromise.then((result) => {
        if (result.success) {
          console.error("[mcp-telegram] Login successful");
        } else {
          console.error(`[mcp-telegram] Login failed: ${result.message}`);
        }
      });

      // Save QR to file as fallback (no data sent to third-party services)
      const base64 = qrDataUrl.replace(/^data:image\/png;base64,/, "");
      const qrFilePath = join(telegram.sessionDir, "qr-login.png");
      await writeFile(qrFilePath, Buffer.from(base64, "base64")).catch(() => {});

      const instructions = [
        "Scan this QR code in Telegram: **Settings → Devices → Link Desktop Device**.",
        "",
        `If the QR image is not visible, it's also saved to: ${qrFilePath}`,
        "",
        "After scanning, run **telegram-status** to verify the connection.",
        "",
        "If the account has two-step verification (2FA), set the `TELEGRAM_2FA_PASSWORD` environment variable to the cloud password and log in again — scanning alone cannot complete a 2FA login.",
      ].join("\n");

      return {
        content: [
          {
            type: "image" as const,
            data: base64,
            mimeType: "image/png" as const,
          },
          {
            type: "text",
            text: instructions,
          },
        ],
      };
    },
  );

  server.registerTool(
    "telegram-logout",
    {
      description:
        "Log out from Telegram completely. Revokes the session on Telegram servers (removes it from Settings → Devices), deletes the local session file, and disconnects. After this you must run telegram-login to re-authenticate.",
      inputSchema: {},
      annotations: DESTRUCTIVE,
    },
    async (_args, { signal }) => {
      const wasConnected = await telegram.connectToLogOut();
      // The user has been told that this call timed out: a late logout would come as a surprise.
      if (signal.aborted) {
        return fail(new Error("Logout did not start: the connection took too long. Nothing was done, try again."));
      }

      if (!wasConnected && !telegram.hasLocalSession()) {
        return fail(new Error("Not logged in. Nothing to log out from."));
      }

      try {
        const revoked = await telegram.logOut();
        if (!wasConnected) {
          return ok("Local session removed (was already disconnected). Server-side revoke was not performed.");
        }
        if (revoked) {
          return ok("Logged out. Session revoked on Telegram servers and removed locally.");
        }
        return fail(
          new Error(
            "Local session removed, but server-side revoke could not be confirmed. Open 'Settings → Devices' in Telegram and terminate the session manually if it is still listed.",
          ),
        );
      } catch (err) {
        // Local file removal failed (read-only FS, permission denied, etc.).
        // Never claim local cleanup succeeded when the file may still be on disk.
        return fail(
          new Error(
            `Failed to remove local session file: ${err instanceof Error ? err.message : String(err)}. ` +
              `Delete it manually (check telegram-status for the path).`,
          ),
        );
      }
    },
  );
}
