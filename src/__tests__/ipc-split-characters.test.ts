import assert from "node:assert";
import { EventEmitter } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { describe, it } from "node:test";
import { IpcClient } from "../client.js";
import { encodeMessage, type IpcToolResponse } from "../ipc-protocol.js";
import { handleClient } from "../master.js";
import { cleanupIpcEndpoint, makeIpcEndpoint } from "./ipc-endpoint.helper.js";

/**
 * A socket hands data over in chunks (64 KB and up) that end anywhere, in the middle of a character
 * too. Each chunk used to be decoded by itself, so long answers in a second window came with "��"
 * in place of letters outside of ASCII.
 */
const TEXT = "Рабочая группа по закупкам, 日本語, 👩‍💻";

class FakeSocket extends EventEmitter {
  written: string[] = [];
  destroyed = false;

  write(data: string) {
    this.written.push(data);
    return true;
  }

  destroy() {
    this.destroyed = true;
    this.emit("close");
  }

  /** The worst case: every byte in a chunk of its own. */
  receiveByByte(data: string) {
    for (const byte of Buffer.from(data)) this.emit("data", Buffer.from([byte]));
  }
}

/** A connection owner with one tool, which answers with the text it was called with. */
function own(socket: Socket) {
  const echo = { handler: async (args: Record<string, unknown>) => ({ text: args.text }) };
  handleClient(socket, { _registeredTools: { echo } } as never, {} as never);
}

describe("characters split between chunks of the IPC socket", () => {
  it("reach the second window whole", async () => {
    const socket = new FakeSocket();
    const client = new IpcClient({ connectFn: () => socket as unknown as Socket });
    setImmediate(() => socket.emit("connect"));
    await client.connect();
    const answer = client.call("echo", {});
    const { id } = JSON.parse(socket.written[0]);
    const response: IpcToolResponse = { type: "tool_response", id, result: { text: TEXT } };
    // Two in a row: what is left of the first must not leak into the second.
    socket.receiveByByte(encodeMessage({ ...response, id: "another" }) + encodeMessage(response));
    assert.deepStrictEqual(await answer, { text: TEXT });
    client.destroy();
  });

  it("reach the connection owner whole", async () => {
    const socket = new FakeSocket();
    own(socket as unknown as Socket);
    socket.receiveByByte(encodeMessage({ type: "tool", id: "1", tool: "echo", args: { text: TEXT } }));
    // The tool answers in a few turns of the event loop; a lost request must fail, not hang.
    for (let turn = 0; turn < 100 && !socket.written.length; turn++) await new Promise((r) => setImmediate(r));
    assert.strictEqual(socket.written.length, 1);
    assert.deepStrictEqual(JSON.parse(socket.written[0]).result, { text: TEXT });
    socket.destroy();
  });

  it("survive a real socket in messages of several chunks, both ways", async () => {
    const endpoint = makeIpcEndpoint("mcp-split-test");
    const server = createServer(own);
    await new Promise<void>((resolve) => server.listen(endpoint, resolve));
    const client = new IpcClient({ connectFn: () => connect(endpoint) });
    try {
      assert.ok(await client.connect());
      // An odd number of bytes in front moves the characters against the chunk borders.
      for (const shift of ["", "x", "xx"]) {
        const text = shift + TEXT.repeat(8000);
        const { text: echoed } = (await client.call("echo", { text })) as { text: string };
        assert.strictEqual(echoed.length, text.length);
        assert.ok(echoed === text, "the text came back changed");
      }
    } finally {
      client.destroy();
      await new Promise((resolve) => server.close(resolve));
      cleanupIpcEndpoint(endpoint);
    }
  });
});
