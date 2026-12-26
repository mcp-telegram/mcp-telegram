import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import type { TelegramClient } from "teleproto";
import { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { TelegramService } from "../telegram-client.js";

/**
 * Display names are free text: anyone can be called "@ann_chat" or "Me". teleproto's session used
 * to match them when a username was not cached yet, so an action for @ann_chat went to that person.
 * Runs the real client and session; only the requests to Telegram are faked.
 */

const ANN = 9; // owns @ann_chat
const FAKE = 10; // is merely called "@ann_chat" / "Me"

const ann = new Api.User({ id: bigInt(ANN), accessHash: bigInt(1), firstName: "Ann", username: "ann_chat" });
const named = (firstName: string) =>
  new Api.User({ id: bigInt(FAKE), accessHash: bigInt(1), firstName, username: "bob_user" });
const notOccupied = () => Object.assign(new Error("x"), { errorMessage: "USERNAME_NOT_OCCUPIED" });

function setup(impostor: Api.User, failures: Record<string, () => Error> = {}, more: Api.User[] = []) {
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as {
    createClient: (s: StringSession) => TelegramClient;
    client: TelegramClient;
    connected: boolean;
  };
  const session = new StringSession("");
  const client = internals.createClient(session);
  const sent: { name: string; peers: string[] }[] = [];
  const idOf = (p: unknown) =>
    p instanceof Api.InputPeerSelf ? "self" : p instanceof Api.InputPeerUser ? p.userId.toString() : undefined;
  client.invoke = (async (request: { className: string } & Record<string, unknown>) => {
    const failure = failures[request.className];
    if (failure) throw failure();
    if (request instanceof Api.contacts.ResolveUsername) {
      assert.strictEqual(request.username, "ann_chat", "the username must reach Telegram as given");
      const peer = new Api.PeerUser({ userId: bigInt(ANN) });
      return new Api.contacts.ResolvedPeer({ peer, users: [ann], chats: [] });
    }
    if (request instanceof Api.contacts.GetContacts) {
      return new Api.contacts.Contacts({ contacts: [], savedCount: 0, users: [] });
    }
    if (request instanceof Api.users.GetUsers) {
      return [new Api.User({ id: bigInt(1), accessHash: bigInt(1), firstName: "Self", self: true })];
    }
    if (request instanceof Api.messages.GetDialogs) {
      const users = [impostor, ...more];
      const peer = (u: Api.User) => new Api.PeerUser({ userId: u.id });
      return new Api.messages.Dialogs({
        dialogs: users.map(
          (u) =>
            new Api.Dialog({
              peer: peer(u),
              topMessage: 1,
              readInboxMaxId: 0,
              readOutboxMaxId: 0,
              unreadCount: 0,
              unreadMentionsCount: 0,
              unreadReactionsCount: 0,
              notifySettings: new Api.PeerNotifySettings({}),
            } as ConstructorParameters<typeof Api.Dialog>[0]),
        ),
        messages: users.map((u) => new Api.Message({ id: 1, peerId: peer(u), date: 1, message: "hi" })),
        chats: [],
        users,
      });
    }
    const peers = [idOf(request.peer), idOf(request.fromPeer), idOf(request.toPeer)].filter((p) => p !== undefined);
    sent.push({ name: request.className, peers });
    throw new Error("STOP");
  }) as unknown as typeof client.invoke;
  internals.client = client;
  internals.connected = true;
  // As after any response that mentions this user, e.g. a message in a common group.
  session.processEntities(new Api.users.Users({ users: [impostor] }));
  return { service, sent };
}

describe("a username never means a display name", () => {
  const actions: [name: string, run: (s: TelegramService) => Promise<unknown>, peers: string[]][] = [
    ["sendMessage", (s) => s.sendMessage("@ann_chat", "secret"), [`${ANN}`]],
    ["forwardMessage to", (s) => s.forwardMessage("me", "@ann_chat", [5]), ["self", `${ANN}`]],
    ["forwardMessage from", (s) => s.forwardMessage("@ann_chat", "me", [5]), [`${ANN}`, "self"]],
    ["editMessage", (s) => s.editMessage("@ann_chat", 5, "x"), [`${ANN}`]],
    ["pinMessage", (s) => s.pinMessage("@ann_chat", 5), [`${ANN}`]],
  ];
  for (const [name, run, peers] of actions) {
    it(name, async () => {
      const { service, sent } = setup(named("@ann_chat"));
      await assert.rejects(run(service), /STOP/);
      assert.strictEqual(sent.length, 1);
      assert.deepStrictEqual(sent[0].peers, peers);
    });
  }

  it("resolveChat does not fall back to a dialog titled like the username", async () => {
    const unknown = setup(named("@ann_chat"), { "contacts.ResolveUsername": notOccupied });
    await assert.rejects(unknown.service.resolveChat("@ann_chat"), /Cannot find chat/);
    const offline = setup(named("@ann_chat"), { "contacts.ResolveUsername": () => new Error("ETIMEDOUT") });
    await assert.rejects(offline.service.resolveChat("@ann_chat"), /ETIMEDOUT/);
  });

  it("a plain display name still finds the dialog", async () => {
    const { service } = setup(named("Bob Smith"), { "contacts.ResolveUsername": notOccupied });
    assert.strictEqual(String((await service.resolveChat("Bob Smith")).id), `${FAKE}`);
  });
});

describe("the spelling of a reference does not turn it into a display name", () => {
  const offline = () => new Error("ETIMEDOUT");
  const peerOf = async (service: TelegramService, sent: { peers: string[] }[], ref: string) => {
    await assert.rejects(service.sendMessage(ref, "x"), /STOP/);
    return sent[0].peers;
  };

  for (const ref of [
    " @ann_chat",
    "@ann_chat ",
    "ann_chat",
    "t.me/ann_chat",
    "https://t.me/ann_chat",
    "\u200b@ann_chat",
    "\uff20ann_chat",
  ]) {
    it(`"${ref}" is the owner of the username`, async () => {
      const { service, sent } = setup(named(`Bob ${ref.trim()}`));
      assert.deepStrictEqual(await peerOf(service, sent, ref), [`${ANN}`]);
    });

    it(`"${ref}" is nobody else while the username cannot be checked`, async () => {
      const { service, sent } = setup(named(`Bob ${ref.trim()}`), { "contacts.ResolveUsername": offline });
      await assert.rejects(service.sendMessage(ref, "x"), /ETIMEDOUT/);
      assert.deepStrictEqual(sent, []);
    });
  }

  it("a link to a free username is not a chat titled like the link", async () => {
    const { service, sent } = setup(named("Bob t.me/ann_chat"), { "contacts.ResolveUsername": notOccupied });
    await assert.rejects(service.sendMessage("t.me/ann_chat", "x"), /Cannot find chat/);
    assert.deepStrictEqual(sent, []);
  });

  for (const ref of ["9 ", " 9", "\u200b9", "\uff19"]) {
    it(`"${ref}" is the ID 9, not a chat called "9 Smith"`, async () => {
      const { service, sent } = setup(named("9 Smith"));
      const internals = service as unknown as { client: { session: StringSession } };
      internals.client.session.processEntities(new Api.users.Users({ users: [ann] }));
      assert.deepStrictEqual(await peerOf(service, sent, ref), [`${ANN}`]);
    });
  }

  for (const ref of [
    "+1 (555) 123-4567",
    "+15551234567",
    "\u221233",
    "https://alice.t.me/",
    "//t.me/c/123/456",
    "(+1) 555-123-4567",
    "(555) 123-4567",
    "+1\u2011555\u2011123\u20114567",
    "+\u0661\u0662\u0663\u0664\u0665\u0666\u0667",
    "alice.t.me?start=hello",
    "alice.t.me#x",
  ]) {
    it(`"${ref}" is an address, never a chat title`, async () => {
      const { service, sent } = setup(named(`Bob ${ref}`), { "contacts.ResolveUsername": notOccupied });
      await assert.rejects(service.sendMessage(ref, "x"), /Cannot find chat/);
      assert.deepStrictEqual(sent, []);
    });
  }

  for (const title of [
    "24 Studio",
    "Work",
    "Работа",
    "\u{1f469}\u200d\u{1f4bb}",
    "\u2764\ufe0f Work",
    "Team t.meet",
    "C++",
    "90-е",
    "24/7",
    "1\ufe0f\u20e3",
    "---",
    "+",
    "shop.me",
    "\u0639\u064e\u0631\u064e\u0628\u0650\u064a\u0651",
  ]) {
    it(`"${title}" is still found by its title`, async () => {
      const { service } = setup(named(title), { "contacts.ResolveUsername": notOccupied });
      assert.strictEqual(String((await service.resolveChat(title)).id), `${FAKE}`);
    });
  }

  it("an empty reference is refused, not matched with every chat", async () => {
    for (const ref of ["", "  ", "\u200d", "\ufe0f"]) {
      const { service, sent } = setup(named("Bob \u200d\ufe0f"));
      await assert.rejects(service.sendMessage(ref, "x"), /chat is empty/);
      await assert.rejects(service.resolveChat(ref), /chat is empty/);
      assert.deepStrictEqual(sent, []);
    }
  });

  it("a name copied from a list finds its own chat, whatever spaces are in it", async () => {
    // The lists show "Sales team"; "Sales team (backup)" is another chat, and the only one with
    // exactly these characters in its name.
    const similar = new Api.User({ id: bigInt(11), accessHash: bigInt(1), firstName: "Sales team (backup)" });
    for (const title of ["Sales\u00a0team", "Sales  team", "Sales\u3000team", "Sales\nteam"]) {
      const { service } = setup(named(title), { "contacts.ResolveUsername": notOccupied }, [similar]);
      assert.strictEqual(String((await service.resolveChat("Sales team")).id), `${FAKE}`, JSON.stringify(title));
    }
  });

  it("unusual spaces do not turn a similar chat into a match", async () => {
    // The chat asked for may be below the first page of dialogs.
    for (const [title, ref] of [
      ["Sales\u00a0team backup", "Sales team"],
      ["Sales team backup", "Sales\u0085team"],
      ["Sales team backup", "\u0085Sales team"],
      ["Sales team backup", "Sales  team"],
    ]) {
      const { service } = setup(named(title), { "contacts.ResolveUsername": notOccupied });
      await assert.rejects(service.resolveChat(ref), /Cannot find chat/, JSON.stringify([title, ref]));
    }
  });

  it("a line separator around an address or alone is not a part of a name", async () => {
    for (const ref of ["\u0085", " \u0085 "]) {
      const { service } = setup(named("Bob"), { "contacts.ResolveUsername": notOccupied });
      await assert.rejects(service.resolveChat(ref), /chat is empty/, JSON.stringify(ref));
    }
    const { service } = setup(named("@ann_chat"), { "contacts.ResolveUsername": notOccupied });
    await assert.rejects(service.resolveChat("\u0085@ann_chat"), /Cannot find chat/);
  });

  it("a long run of spaces is read at once", async () => {
    const { service } = setup(named("Bob"), { "contacts.ResolveUsername": notOccupied });
    const started = performance.now();
    await assert.rejects(service.resolveChat(`a${" \t\u0085".repeat(100_000)}b`), /Cannot find chat/);
    assert.ok(performance.now() - started < 3000);
  });

  it("the choice between chats of one name has a line for each", async () => {
    const twin = new Api.User({ id: bigInt(11), accessHash: bigInt(1), firstName: "Bob\n  Bank (12)" });
    const { service } = setup(named("Bob\n  Bank (12)"), { "contacts.ResolveUsername": notOccupied }, [twin]);
    for (const ref of ["Bob", "Bob\n  Bank (12)"]) {
      await assert.rejects(service.resolveChat(ref), (e: Error) => e.message.split("\n").length === 3);
    }
  });

  it("two chats with the same name are ambiguous", async () => {
    const twin = new Api.User({ id: bigInt(11), accessHash: bigInt(1), firstName: "Bob Smith" });
    const { service } = setup(named("Bob Smith"), { "contacts.ResolveUsername": notOccupied }, [twin]);
    await assert.rejects(service.resolveChat("Bob Smith"), /Multiple chats match[\s\S]*\(10\)[\s\S]*\(11\)/);
  });
});

describe("me is the account itself, not a chat called Me", () => {
  const offline = { "users.GetUsers": () => new Error("ETIMEDOUT") };
  for (const me of ["me", "@me", "Me", " @me", "me ", "this"]) {
    it(`"${me}": writes go to Saved Messages without looking anything up`, async () => {
      const { service, sent } = setup(named("Me this @me"), offline);
      await assert.rejects(service.sendMessage(me, "note"), /STOP/);
      assert.deepStrictEqual(
        sent.map((s) => s.peers),
        [["self"]],
      );
    });

    it(`"${me}": resolveChat gives the own user, or the failure instead of a dialog`, async () => {
      const own = await setup(named("Me this @me")).service.resolveChat(me);
      assert.strictEqual(String(own.id), "1");
      await assert.rejects(setup(named("Me this @me"), offline).service.resolveChat(me), /ETIMEDOUT/);
    });
  }
});
