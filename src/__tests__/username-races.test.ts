import assert from "node:assert";
import { afterEach, beforeEach, describe, it } from "node:test";
import bigInt from "big-integer";
import type { TelegramClient } from "teleproto";
import { RPCMessageToError } from "teleproto/errors/index.js";
import { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { CHANGING_HANDS } from "../seen-usernames.js";
import { ChatLookupError, TelegramService } from "../telegram-client.js";

type Pending = { request: Api.AnyRequest; resolve(x: unknown): void; reject(e: Error): void };
type Internals = {
  client: TelegramClient | null;
  connected: boolean;
  sessionString: string;
  createClient(s: StringSession): TelegramClient;
  adoptUsernames(): void;
  usernames: { known: Map<string, unknown> };
  foundBy: Map<string, unknown>;
  entityCache: Map<string, unknown>;
  sessionString: string;
  adoptUsernames: () => void;
  dropDeadClient: () => Promise<void>;
};

const user = (id: number, username?: string, extra: object = {}) =>
  new Api.User({ id: bigInt(id), accessHash: bigInt(id * 7), firstName: `User ${id}`, username, ...extra });
const resolved = (id: number, ...users: Api.TypeUser[]) =>
  new Api.contacts.ResolvedPeer({ peer: new Api.PeerUser({ userId: bigInt(id) }), chats: [], users });
const contacts = (...users: Api.TypeUser[]) => new Api.contacts.Contacts({ contacts: [], savedCount: 0, users });
const active = (...names: string[]) => names.map((username) => new Api.Username({ username, active: true }));
const renamed = (id: number, ...names: string[]) =>
  new Api.UpdateUserName({ userId: bigInt(id), firstName: "A", lastName: "", usernames: active(...names) });
const rpcError = (errorMessage: string) =>
  RPCMessageToError(
    new Api.RpcError({ errorCode: 400, errorMessage }),
    new Api.contacts.GetContacts({ hash: bigInt(0) }),
  );

/**
 * teleproto's own invoke with only the network replaced: its answers reach the session and the
 * caller in the order they would, which a replaced invoke cannot show.
 */
describe("username answers that come together with others", () => {
  let service: TelegramService;
  let client: TelegramClient;
  let sent: string[];
  let read: string[];
  /** Usernames asked for, and what to do with each request in turn; then `owner` answers. */
  let asked: string[];
  let script: ((p: Pending) => void)[];
  let owner: unknown;
  let titled: Api.User[];
  /** Holds the list of dialogs back, and tells that it has been asked for. */
  let dialogs: { asked: boolean; until: Promise<void> } | undefined;
  /** Whether the list of dialogs comes after what has already come is processed. */
  let slowDialogs: boolean;
  /** Puts the replaced network under `client`. */
  let connect: () => void;
  const inner = () => service as unknown as Internals;
  const refusal = (call: Promise<unknown>) =>
    call.then(
      () => assert.fail("it was sent"),
      (e: unknown) => e as Error,
    );
  /** Refused for good, naming the chat that was read and the one that would have got it. */
  const notTheOneRead = async (call: Promise<unknown>) => {
    const e = await refusal(call);
    assert.ok(e instanceof ChatLookupError, String(e));
    assert.match(
      e.message,
      /^Multiple chats match "newshub"\. Nothing was done.*\n {2}Newshub Desk .*\(9\)\n {2}.*\(2\)$/i,
    );
  };

  beforeEach(() => {
    [sent, read, asked, script, titled] = [[], [], [], [], []];
    slowDialogs = true;
    dialogs = undefined;
    owner = resolved(2, user(2, "newshub"));
    service = new TelegramService(1, "hash", { sessionPath: "/nonexistent/session" });
    inner().sessionString = "account-a";
    client = inner().createClient(new StringSession(""));
    inner().adoptUsernames();
    inner().client = client;
    inner().connected = true;
    const answer = (p: Pending) => {
      const { request } = p;
      const idOf = (peer: unknown) => String((peer as Api.InputPeerUser).userId);
      if (request instanceof Api.contacts.ResolveUsername) {
        asked.push(request.username);
        const next = script.shift();
        if (next) next(p);
        else if (owner instanceof Error) p.reject(owner);
        else p.resolve(owner);
      } else if (request instanceof Api.messages.SendMessage) {
        sent.push(idOf(request.peer));
        p.resolve(new Api.UpdateShortSentMessage({ id: 1, pts: 1, ptsCount: 1, date: 0, out: true }));
      } else if (request instanceof Api.messages.GetHistory) {
        read.push(idOf(request.peer));
        p.resolve(new Api.messages.Messages({ messages: [], topics: [], chats: [], users: [] }));
      } else if (request instanceof Api.users.GetUsers && owner instanceof Api.contacts.ResolvedPeer) {
        p.resolve(owner.users);
      } else p.reject(new Error(`unexpected request ${request.className}`));
    };
    connect = () =>
      Object.assign(client, {
        _connectedDeferred: { promise: Promise.resolve() },
        _sender: {
          userDisconnected: false,
          cancelRequest() {},
          addStateToQueue: (p: Pending) => setImmediate(answer, p),
        },
        getDialogs: async () => {
          if (dialogs) dialogs.asked = true;
          await dialogs?.until;
          if (slowDialogs) await new Promise((resolve) => setImmediate(resolve));
          return titled.map((entity) => ({ entity, title: entity.firstName }));
        },
      });
    connect();
  });

  afterEach(async () => {
    Object.assign(client, { _sender: undefined });
    await client.destroy();
  });

  type Seen = {
    owners: Map<string, unknown>;
    requests: Set<{ off: Set<string> }>;
    ask(name: string, send: () => Promise<unknown>): Promise<unknown>;
  };
  const seen = () => (service as unknown as { seenUsernames: WeakMap<object, Seen> }).seenUsernames.get(client) as Seen;
  const refused = (call: Promise<unknown>) => assert.rejects(call, { message: CHANGING_HANDS });
  const was = () => resolved(1, user(1, "newshub"));
  const learns = (x: unknown) => client.session.processEntities(x);
  /** The answer to another request, in the same go. */
  const behind = (x: unknown) => (p: Pending) => {
    let other: Pending | undefined;
    const sender = client._sender as unknown as { addStateToQueue(p: Pending): void };
    const queue = sender.addStateToQueue;
    sender.addStateToQueue = (next) => {
      other = next;
    };
    const first = new Api.InputUser({ userId: bigInt(1), accessHash: bigInt(7) });
    const request =
      x instanceof Error ? new Api.users.GetUsers({ id: [first] }) : new Api.contacts.GetContacts({ hash: bigInt(0) });
    void client.invoke(request).catch(() => {});
    // The request is queued a few microtasks later.
    setImmediate(() => {
      sender.addStateToQueue = queue;
      p.resolve(was());
      if (x instanceof Error) other?.reject(x);
      else other?.resolve(x);
    });
  };

  const contradictions: [string, (p: Pending) => void][] = [
    ["another answer, the chat renamed", behind(contacts(user(1, "archive")))],
    ["another answer, the username on somebody else", behind(contacts(user(2, "newshub", { min: true })))],
    ["another answer, the user deleted", behind(contacts(user(1, undefined, { deleted: true })))],
    [
      "another answer with the updates inside, the username on somebody else",
      behind(
        new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [], users: [user(2, "newshub")], chats: [], date: 0, seq: 0 }),
          missingInvitees: [],
        }),
      ),
    ],
    [
      "another answer with the updates inside, the username given up",
      behind(
        new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [renamed(1, "archive")], users: [], chats: [], date: 0, seq: 0 }),
          missingInvitees: [],
        }),
      ),
    ],
    [
      "another answer, the user deleted with the username still on",
      behind(contacts(user(1, "newshub", { deleted: true }))),
    ],
    [
      "an invite that shows somebody else with the username",
      behind(
        new Api.ChatInvite({
          title: "Group",
          photo: new Api.PhotoEmpty({ id: bigInt(0) }),
          participantsCount: 1,
          participants: [user(2, "newshub", { min: true })],
          color: 0,
        }),
      ),
    ],
    ["another answer, the user not to be reached", behind(rpcError("USER_ID_INVALID"))],
    [
      "an update processed before the answer it came behind",
      (p) => {
        p.resolve(was());
        learns(new Api.UpdateShort({ update: renamed(1), date: 0 }));
      },
    ],
    [
      "an update that gives the username to somebody else",
      (p) => {
        p.resolve(was());
        learns(new Api.UpdateShort({ update: renamed(2, "newshub"), date: 0 }));
      },
    ],
    [
      "an update that comes with an old partial user",
      (p) => {
        p.resolve(was());
        const users = [user(1, "newshub", { min: true })];
        queueMicrotask(() =>
          learns(new Api.Updates({ updates: [renamed(1, "archive")], users, chats: [], date: 0, seq: 0 })),
        );
      },
    ],
    [
      "something processed a few microtasks later",
      (p) => {
        p.resolve(was());
        let left = 8;
        const later = () => (left-- > 0 ? queueMicrotask(later) : learns(contacts(user(2, "newshub"))));
        later();
      },
    ],
  ];
  for (const [what, together] of contradictions) {
    for (const ref of ["@newshub", "newshub", "https://t.me/newshub"]) {
      it(`${what}: nothing goes to ${ref} until it is asked for again`, async () => {
        script = [together];
        await refused(service.sendMessage(ref, "1"));
        assert.deepEqual([sent, asked.length, seen().owners.has("newshub")], [[], 1, false]);
        await service.sendMessage(ref, "2");
        await service.getMessages(ref, 5);
        assert.deepEqual([sent, read, asked.length], [["2"], ["2"], 2]);
      });
    }
  }

  it("a deleted user counts even if the answer did not list the username", async () => {
    const gone = [new Api.UserEmpty({ id: bigInt(1) }), user(1, undefined, { deleted: true })];
    for (const [i, now] of gone.entries()) {
      asked = [];
      script = [
        (p) => {
          p.resolve(resolved(1, user(1)));
          learns([now]);
        },
      ];
      await refused(service.sendMessage(`@newshub${i}`, "1"));
      assert.equal(asked.length, 1);
    }
  });

  it("a username of a chat closed to the account is not one that changes hands", async () => {
    const closed = new Api.ChannelForbidden({ id: bigInt(5), accessHash: bigInt(35), title: "Closed" });
    const peer = new Api.PeerChannel({ channelId: bigInt(5) });
    owner = new Api.contacts.ResolvedPeer({ peer, chats: [closed], users: [] });
    assert.equal(await client.getEntity("@closed"), closed);
    assert.equal(asked.length, 1);
  });

  it("two requests for one username that are answered differently both fail", async () => {
    // The second answer names the new owner without listing the username on it.
    for (const other of [resolved(2, user(2)), rpcError("USERNAME_NOT_OCCUPIED")]) {
      [sent, asked] = [[], []];
      learns(contacts(user(2)));
      const both: Pending[] = [];
      const together = (p: Pending) => {
        if (both.push(p) < 2) return;
        both[0].resolve(was());
        if (other instanceof Error) both[1].reject(other);
        else both[1].resolve(other);
      };
      script = [together, together];
      const sending = refused(service.sendMessage("@newshub", "1"));
      while (asked.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      await assert.rejects(client.getEntity("@newshub"));
      await sending;
      await service.sendMessage("@newshub", "2");
      assert.deepEqual(sent, ["2"]);
    }
  });

  it("a username that left once is not a title on that connection, whoever asked for it", async () => {
    titled = [user(9, "someone_else", { firstName: "Newshub" })];
    const calls = [
      () => service.sendMessage("newshub", "1"),
      () => service.sendMessage("@newshub", "1"),
      () => service.getMessages("newshub", 5),
      () => service.getProfile("newshub"),
      () => service.getContactStatus("newshub"),
    ];
    const anew = () => {
      inner().client = client = inner().createClient(new StringSession(""));
      inner().foundBy.clear();
      connect();
    };
    owner = rpcError("USERNAME_NOT_OCCUPIED");
    for (const call of calls) {
      anew();
      script = [contradictions[0][1]];
      await refused(call());
      // Whatever happens to the next request, it is retried and finds nobody.
      script = [(p) => p.reject(new Error("ETIMEDOUT"))];
      await assert.rejects(service.sendMessage("newshub", "2"), /Cannot find chat/);
      await assert.rejects(service.sendMessage("NewsHub", "3"), /Cannot find chat/);
    }
    assert.deepEqual(sent, []);
    // On another connection the name was never a username.
    anew();
    await service.sendMessage("newshub", "4");
    assert.deepEqual(sent, ["9"]);
  });

  it("a username switched off counts even if the answer did not list it", async () => {
    const off = [new Api.Username({ username: "newshub", active: false })];
    script = [
      (p) => {
        p.resolve(resolved(1, user(1, "primary1")));
        learns(contacts(user(1, "primary1", { usernames: off })));
      },
    ];
    await refused(service.sendMessage("@newshub", "1"));
    // Unless that is how the answer itself puts it.
    asked = [];
    owner = resolved(1, user(1, "primary1", { usernames: off }));
    await client.getEntity("@newshub");
    assert.equal(asked.length, 1);
  });

  it("a message sent while the same name is read does not go to a chat with that title", async () => {
    titled = [user(9, "someone_else", { firstName: "Newshub" })];
    const negative = rpcError("USERNAME_NOT_OCCUPIED");
    for (const next of [resolved(2, user(2, "newshub")), negative]) {
      for (const [reversed, slow] of [
        [false, true],
        [true, true],
        [false, false],
        [true, false],
      ]) {
        slowDialogs = slow;
        inner().client = client = inner().createClient(new StringSession(""));
        inner().usernames.known.clear();
        inner().foundBy.clear();
        inner().entityCache.clear();
        connect();
        [sent, read, owner] = [[], [], next];
        const both: Pending[] = [];
        const together = (p: Pending) => {
          both.push(p);
          if (both.length < 2) return;
          const answers = [() => both[0].resolve(was()), () => both[1].reject(negative)];
          for (const give of reversed ? answers.reverse() : answers) give();
        };
        script = [together, together];
        const reading = service.getMessages("newshub", 5);
        while (both.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
        await Promise.allSettled([reading, service.sendMessage("newshub", "1")]);
        await Promise.allSettled([service.sendMessage("newshub", "2")]);
        assert.ok(!sent.includes("9") && !read.includes("9"), `${sent} ${read}`);
        assert.deepEqual(sent, next === negative ? [] : ["2"]);
      }
    }
  });

  describe("a call finds a title while another one is still asking for the username", () => {
    const free = rpcError("USERNAME_NOT_OCCUPIED");
    const until = async (done: () => boolean) => {
      while (!done()) await new Promise((resolve) => setTimeout(resolve, 5));
    };
    const send = () => service.sendMessage("newshub", "1");
    const look = () => service.getMessages("newshub", 5);

    for (const [who, first, second] of [
      ["reading finds the title", send, look],
      ["sending finds the title", look, send],
    ] as const) {
      for (const dialogsFirst of [true, false]) {
        it(`${who}, ${dialogsFirst ? "before" : "after"} the username turns out to have left`, async () => {
          titled = [user(9, "someone_else", { firstName: "Newshub" })];
          let show = () => {};
          dialogs = { asked: false, until: new Promise((resolve) => (show = resolve)) };
          const held: Pending[] = [];
          script = [(p) => held.push(p), (p) => held.push(p)];
          const byName = first().then(
            () => "done",
            (e: Error) => e.message,
          );
          await until(() => held.length === 1);
          const byTitle = second().then(
            () => "done",
            (e: Error) => e.message,
          );
          await until(() => held.length === 2);
          held[1].reject(free);
          await until(() => dialogs?.asked === true);
          const leave = async () => {
            held[0].resolve(was());
            learns(new Api.UpdateShort({ update: renamed(1, "archive"), date: 0 }));
            assert.match(await byName, /changing hands/);
          };
          if (dialogsFirst) {
            show();
            assert.equal(await byTitle, "done");
            await leave();
          } else {
            await leave();
            show();
            assert.match(await byTitle, /Cannot find chat/);
          }

          // From now on it is a username, whoever has it.
          [sent, read] = [[], []];
          owner = free;
          await assert.rejects(send(), /Cannot find chat/);
          await assert.rejects(look(), /Cannot find chat/);
          owner = resolved(2, user(2, "newshub"));
          await service.getContactStatus("newshub").catch(() => {});
          await send();
          await look();
          assert.deepEqual([sent, read], [["2"], ["2"]]);
        });
      }
    }

    it("a username asked for with @ counts for the title search under way as well", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub" })];
      let show = () => {};
      dialogs = { asked: false, until: new Promise((resolve) => (show = resolve)) };
      script = [(p) => p.reject(free), contradictions[0][1]];
      const byTitle = send().then(
        () => "done",
        (e: Error) => e.message,
      );
      await until(() => dialogs?.asked === true);
      await refused(client.getEntity("@newshub"));
      show();
      assert.match(await byTitle, /Cannot find chat/);
      assert.deepEqual(sent, []);
    });

    it("a title found before the username got its owner does not stay either", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub" })];
      const held: Pending[] = [];
      script = [(p) => held.push(p), (p) => p.reject(free)];
      const byName = refused(send());
      await until(() => held.length === 1);
      await look();
      held[0].resolve(owner);
      await byName;
      await service.getContactStatus("newshub").catch(() => {});
      await send();
      await look();
      assert.deepEqual([sent, read], [["2"], ["9", "2"]]);
    });

    it("nor does a chat read by a part of its title", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      const held: Pending[] = [];
      script = [(p) => held.push(p), (p) => p.reject(free)];
      const byName = refused(send());
      await until(() => held.length === 1);
      await look();
      assert.equal(inner().foundBy.get("newshub"), "part of title");
      held[0].resolve(owner);
      await byName;
      assert.notEqual(inner().foundBy.get("newshub"), "part of title");
      await service.getContactStatus("newshub").catch(() => {});
      await look();
      assert.deepEqual([sent, read], [[], ["9", "2"]]);
      await notTheOneRead(send());
      await notTheOneRead(service.sendMessage("Newshub", "x"));
      assert.deepEqual(sent, []);
    });

    it("an answer stays out of the chat of the username when a part of a title was read before it", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      script = [(p) => p.reject(free)];
      await look();
      await notTheOneRead(send());
      await notTheOneRead(send());
      // The chat read before is reached by its ID, and the newcomer by the address.
      await service.sendMessage("@newshub", "x");
      assert.deepEqual([read, sent], [["9"], ["2"]]);
    });

    it("nor does it go there when the answer to the sending call comes while the chat is read", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      let show = () => {};
      dialogs = { asked: false, until: new Promise((resolve) => (show = resolve)) };
      const held: Pending[] = [];
      script = [(p) => p.reject(free), (p) => held.push(p)];
      const reading = look();
      await until(() => dialogs?.asked === true);
      const sending = refusal(send());
      await until(() => held.length === 1);
      show();
      await reading;
      held[0].resolve(owner);
      await sending;
      await notTheOneRead(send());
      assert.deepEqual([read, sent], [["9"], []]);
    });

    it("nor when another reading call has rewritten what the name stands for", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      const held: Pending[] = [];
      script = [(p) => held.push(p), (p) => p.reject(free)];
      const slow = look();
      await until(() => held.length === 1);
      await look();
      held[0].resolve(owner);
      await refused(slow);
      await look(); // the name is a username by now
      assert.deepEqual(read, ["9", "2"]);
      await notTheOneRead(send());
      assert.deepEqual(sent, []);
    });

    it("nor by a call that takes a name for a username only", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      script = [(p) => p.reject(free)];
      await look();
      for (const change of [
        () => service.createPoll("newshub", "q", ["a", "b"]),
        () => service.reportSpam("newshub"),
        () => service.blockUser("newshub"),
        () => service.addContact("newshub", "A"),
      ]) {
        const e = await refusal(change());
        assert.ok(e instanceof ChatLookupError, String(e));
        assert.match(e.message, /^Multiple chats match "newshub"\. Nothing was done.*Newshub Desk .*\(9\)/s);
      }
      await service.getProfile("newshub").catch((e: unknown) => assert.ok(!(e instanceof ChatLookupError), String(e)));
    });

    it("an explicit username is still joined, and one unclear invitee does not hold up the others", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      script = [(p) => p.reject(free)];
      await look();
      for (const address of ["@newshub", "https://t.me/newshub"]) {
        await assert.rejects(service.joinChat(address), (e: unknown) => !(e instanceof ChatLookupError), address);
      }
      assert.ok((await refusal(service.joinChat("newshub"))) instanceof ChatLookupError);
      const invited: unknown[] = [];
      const invoke = client.invoke.bind(client);
      (client as { invoke: unknown }).invoke = async (request: unknown, ...rest: []) => {
        if (!(request instanceof Api.messages.CreateChat)) return invoke(request as never, ...rest);
        invited.push(...request.users.map((u) => String((u as Api.InputUser).userId)));
        throw new Error("enough");
      };
      await assert.rejects(service.createGroup({ title: "t", users: ["newshub", "@newshub"] }), /enough/);
      assert.deepEqual(invited, ["2"]);
    });

    it("says why nobody could be invited: the flood wait first, then the unclear name", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub: No user has it" })];
      script = [(p) => p.reject(free)];
      await look();
      const create = async (...users: string[]) => (await refusal(service.createGroup({ title: "t", users }))).message;
      assert.match(await create("newshub"), /several chats match/);
      const getEntity = client.getEntity;
      (client as { getEntity: unknown }).getEntity = async () => {
        throw Object.assign(new Error("A wait of 3600 seconds is required"), { errorMessage: "FLOOD_WAIT_3600" });
      };
      assert.match(await create("newshub", "@friend"), /FLOOD_WAIT_3600/);
      client.getEntity = getEntity;
    });

    it("nor after the same account has reconnected; another login starts anew", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      script = [(p) => p.reject(free)];
      await look();
      const reconnect = async (session: string) => {
        await inner().dropDeadClient();
        inner().sessionString = session;
        inner().client = client = inner().createClient(new StringSession(""));
        Object.assign(service, { connected: true });
        inner().adoptUsernames();
        connect();
      };
      await reconnect(inner().sessionString);
      await notTheOneRead(send());
      await reconnect("another login");
      await send();
      assert.deepEqual(sent, ["2"]);
    });

    it("a late answer to a replaced client does not touch a title found on the new one", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub" })];
      const held: Pending[] = [];
      script = [(p) => held.push(p), (p) => p.reject(free)];
      const old = client;
      const late = client.getEntity("@newshub");
      await until(() => held.length === 1);
      await send();
      inner().client = client = inner().createClient(new StringSession(""));
      connect();
      held[0].resolve(owner);
      await assert.rejects(late);
      assert.equal(inner().foundBy.get("newshub"), "title");
      Object.assign(old, { _sender: undefined });
      await old.destroy();
    });

    it("a title stays if nobody turns out to have the username", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub" })];
      owner = free;
      const held: Pending[] = [];
      let show = () => {};
      dialogs = { asked: false, until: new Promise((resolve) => (show = resolve)) };
      script = [(p) => p.reject(free), (p) => held.push(p)];
      const byTitle = send();
      await until(() => dialogs?.asked === true);
      const status = assert.rejects(service.getContactStatus("newshub"));
      await until(() => held.length === 1);
      show();
      await byTitle;
      held[0].reject(free);
      await status;
      // Another chat of that name has appeared since.
      titled.push(user(8, "someone_other", { firstName: "Newshub" }));
      await send();
      await look();
      assert.deepEqual([sent, read], [["9", "9"], ["9"]]);
    });

    it("a chat read by a part of its title stays for reading, and only for that", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub Desk" })];
      owner = free;
      await look();
      const before = asked.length;
      await look();
      assert.equal(asked.length, before, "Telegram is not asked again");
      await assert.rejects(send(), /There is no chat "newshub"/);
      await look();
      assert.deepEqual([sent, read], [[], ["9", "9", "9"]]);
    });

    it("a title found before stays, whatever happens to a username like it", async () => {
      titled = [user(9, "someone_else", { firstName: "Newshub" })];
      owner = free;
      await send();
      script = [contradictions[0][1]];
      await refused(service.sendMessage("@newshub", "2"));
      await send();
      await look();
      assert.deepEqual([sent, read], [["9", "9"], ["9"]]);
    });
  });

  it("a message sent at the same time does not go by an answer that is still being checked", async () => {
    for (const early of [true, false]) {
      [sent, asked] = [[], []];
      learns(contacts(user(2)));
      let second: Promise<unknown> | undefined;
      script = [
        (p) => {
          second = service.sendMessage("@newshub", "2");
          // Both messages wait for the same slot; the answer comes when the second one gets it.
          setTimeout(() => {
            const update = () => learns(new Api.UpdateShort({ update: renamed(1, "archive"), date: 0 }));
            p.resolve(was());
            if (early) update();
            else queueMicrotask(update);
          }, 50);
        },
      ];
      await refused(service.sendMessage("@newshub", "1"));
      // It came in the middle: asked for by itself, or refused as well.
      await second?.catch((e: Error) => assert.equal(e.message, CHANGING_HANDS));
      await service.sendMessage("@newshub", "3");
      assert.ok(!sent.includes("1") && sent.includes("2"), String(sent));
    }
  });

  it("reading does not go by an answer that is still being checked", async () => {
    const holding: Pending[] = [];
    script = [(p) => holding.push(p)];
    const asking = client.getEntity("@newshub");
    while (holding.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    learns(was());
    await service.getMessages("@newshub", 5);
    assert.deepEqual(read, ["2"]);
    holding[0].resolve(owner);
    await refused(asking);
  });

  it("reading does not go by a remembered owner once Telegram has named another one", async () => {
    // The answer does not list the username itself, so only the request knows what it is about.
    for (const ref of ["@newshub", "newshub"]) {
      [read, sent] = [[], []];
      owner = was();
      await client.getEntity("@newshub");
      assert.equal(inner().usernames.known.size, 1);
      let reading: Promise<unknown> | undefined;
      owner = resolved(2, user(2));
      script = [
        (p) => {
          p.resolve(owner);
          setImmediate(() => {
            reading = service.getMessages(ref, 5);
          });
        },
      ];
      await client.getEntity("@newshub");
      await reading;
      await service.getMessages(ref, 5);
      assert.deepEqual(read, ["2", "2"]);
    }
  });

  it("a contradiction is not taken for another error, whatever the username is", async () => {
    titled = ["networknews", "internalnews", "timeoutnews", "peer_id_invalid", "username_invalid"].map((name, i) =>
      user(10 + i, undefined, { firstName: `${name} desk` }),
    );
    for (const { firstName } of titled) {
      const name = String(firstName).split(" ")[0];
      for (const ref of [`@${name}`, name]) {
        asked = [];
        const again = (p: Pending) => {
          p.resolve(resolved(1, user(1, name)));
          learns(new Api.UpdateShort({ update: renamed(1), date: 0 }));
        };
        script = [again];
        await refused(service.sendMessage(ref, "1"));
        assert.equal(asked.length, 1, ref);
        assert.equal(seen().owners.size, 0);
      }
    }
    assert.deepEqual([sent, inner().usernames.known.size], [[], 0]);
  });

  it("what does not contradict the answer costs no second request", async () => {
    for (const next of [
      contacts(user(1, "newshub")),
      contacts(user(1, undefined, { min: true })),
      contacts(user(3, "somebody")),
    ]) {
      asked = [];
      script = [behind(next)];
      await client.getEntity("@newshub");
      assert.equal(asked.length, 1);
    }
    // The answer did not list the username, nor does the same user later.
    asked = [];
    script = [
      (p) => {
        p.resolve(resolved(1, user(1)));
        learns(contacts(user(1)));
      },
    ];
    await client.getEntity("@newshub");
    assert.equal(asked.length, 1);
  });

  it("a late list with the former owner does not take the username back", async () => {
    owner = resolved(2, user(2, "newshub"));
    await service.sendMessage("@newshub", "1");
    // It had been put together before the username moved. The second page comes later still.
    learns(contacts(user(4, "somebody"), user(1, "newshub")));
    learns(contacts(user(1, "newshub")));
    await service.sendMessage("@newshub", "2");
    await service.getMessages("@newshub", 5);
    assert.deepEqual([sent, read, asked.length], [["2", "2"], ["2"], 2]);
    // Once Telegram has told whose it is, chats shown with it count again.
    learns(contacts(user(2, "newshub")));
    await service.sendMessage("@newshub", "3");
    assert.equal(asked.length, 2);
  });

  it("after a refusal a late chat with the username is not written to without asking", async () => {
    script = [
      (p) => {
        // Told in part, so there is no owner yet to compare the answer with.
        learns(contacts(user(1, "newshub", { min: true })));
        p.resolve(owner);
      },
    ];
    await refused(service.sendMessage("@newshub", "1"));
    learns(contacts(user(1, "newshub")));
    await service.sendMessage("@newshub", "2");
    await service.getMessages("@newshub", 5);
    assert.deepEqual([sent, read, asked.length], [["2"], ["2"], 2]);
  });

  it("the number of usernames is limited even if Telegram was asked about all of them", async () => {
    const { ask } = seen();
    for (let id = 1; id <= 5001; id++) {
      const answer = resolved(id, user(id, `chat${id}`));
      await ask.call(seen(), `chat${id}`, async () => answer);
    }
    assert.deepEqual([seen().owners.size, seen().owners.has("chat1")], [5000, false]);
  });

  it("a chat that has lost the username does not get it back from a late list", async () => {
    await service.sendMessage("@newshub", "1");
    learns(contacts(user(2, "archive")));
    learns(contacts(user(2, "newshub")));
    owner = resolved(3, user(3, "newshub"));
    await service.sendMessage("@newshub", "2");
    assert.deepEqual([sent, asked.length], [["2", "3"], 2]);
  });

  it("a username that has been asked for is not pushed out by the ones seen in passing", async () => {
    await service.sendMessage("@newshub", "1");
    learns(contacts(...Array.from({ length: 6000 }, (_, i) => user(10 + i, `chat${i}`))));
    assert.equal(seen().owners.size, 5000);
    learns(contacts(user(1, "newshub")));
    await service.sendMessage("@newshub", "2");
    assert.deepEqual([sent, asked.length], [["2", "2"], 2]);
  });

  it("a username that is the main one of one chat and an extra one of another is asked for", async () => {
    learns(contacts(user(1, "newshub")));
    learns(contacts(user(2, "primary2", { usernames: active("newshub") })));
    await service.sendMessage("@newshub", "1");
    assert.deepEqual([sent, asked.length], [["2"], 1]);
  });

  it("an extra username seen in passing is asked for before the first reading too", async () => {
    for (const card of [
      user(1, undefined, { usernames: active("primaryname", "newshub") }),
      user(1, "primaryname", { usernames: active("newshub") }),
    ]) {
      [read, asked] = [[], []];
      inner().usernames.known.clear();
      learns(contacts(user(2)));
      learns(contacts(card));
      await service.getMessages("@newshub", 5);
      assert.deepEqual([read, asked.length], [["2"], 1]);
    }
  });

  it("an extra username that used to be the main one is asked for", async () => {
    learns(contacts(user(1, "newshub")));
    learns(contacts(user(1, undefined, { usernames: active("primaryname", "newshub") })));
    await service.sendMessage("@newshub", "1");
    assert.deepEqual([sent, asked.length], [["2"], 1]);
  });

  it("a request that hangs keeps a limited number of chats, and nothing once cancelled", async () => {
    const abort = new AbortController();
    script = [() => {}];
    const hung = client.invoke(new Api.contacts.ResolveUsername({ username: "pending" }), undefined, {
      abortSignal: abort.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    for (let id = 10; id < 6010; id++) learns(contacts(user(id, `chat${id}`)));
    const { requests } = seen();
    assert.deepEqual(
      [...requests].map((r) => r.off.size),
      [5000],
    );
    abort.abort();
    await assert.rejects(hung, { name: "AbortError" });
    assert.equal(requests.size, 0);
  });

  it("a contradiction is not lost among thousands of other chats", async () => {
    const others = Array.from({ length: 5000 }, (_, i) => user(10 + i, `chat${i}`));
    for (const flood of [contacts(user(1, "archive"), ...others), contacts(...others, user(1, "archive"))]) {
      script = [behind(flood)];
      await refused(service.sendMessage("@newshub", "1"));
    }
    // Too much to tell: what was remembered before is not trusted any more.
    await service.getMessages("@newshub", 5);
    assert.equal(inner().usernames.known.size, 1);
    script = [
      (p) => {
        p.resolve(owner);
        learns(contacts(...others, user(9999, "one_more")));
      },
    ];
    await refused(client.invoke(new Api.contacts.ResolveUsername({ username: "newshub" })));
    assert.deepEqual([sent, inner().usernames.known.size], [[], 0]);
  });

  it("a request cancelled right after Telegram answered fails, as teleproto's own do", async () => {
    const abort = new AbortController();
    script = [
      (p) => {
        p.resolve(was());
        setImmediate(() => abort.abort());
      },
    ];
    const request = new Api.contacts.ResolveUsername({ username: "newshub" });
    await assert.rejects(client.invoke(request, undefined, { abortSignal: abort.signal }), { name: "AbortError" });
  });

  it("a user who has just given the username up counts even if the answer did not list it", async () => {
    for (const early of [true, false]) {
      asked = [];
      script = [
        (p) => {
          p.resolve(resolved(1, user(1)));
          const update = () => learns(new Api.UpdateShort({ update: renamed(1, "archive"), date: 0 }));
          if (early) update();
          else queueMicrotask(update);
        },
      ];
      await refused(service.sendMessage(`@newshub${early}`, "1"));
      assert.equal(asked.length, 1);
    }
  });

  it("a chat inside of an invite does not cost the known owner the username", async () => {
    const late = [user(1, "newshub"), user(1, "newshub", { min: true }), user(2, "archive")];
    for (const card of late) {
      for (const answer of [
        new Api.ChatInvite({
          title: "Group",
          photo: new Api.PhotoEmpty({ id: bigInt(0) }),
          participantsCount: 1,
          participants: [card],
          color: 0,
        }),
        new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [], users: [card], chats: [], date: 0, seq: 0 }),
          missingInvitees: [],
        }),
      ]) {
        [read, sent, asked] = [[], [], []];
        await client.getEntity("@newshub");
        learns(answer);
        await service.getMessages("@newshub", 5);
        await service.sendMessage("@newshub", "1");
        assert.deepEqual([read, sent, asked.length, inner().usernames.known.size], [["2"], ["2"], 1, 1]);
      }
    }
  });

  it("during a pause a name in doubt is not read from the list of dialogs, which may be old", async () => {
    const internals = service as unknown as { deeperDialogEntities(): Promise<unknown> };
    internals.deeperDialogEntities = async () => ({ entities: [user(1, "newshub")] });
    const pause = (p: Pending) =>
      p.reject(
        RPCMessageToError(new Api.RpcError({ errorCode: 420, errorMessage: "FLOOD_WAIT_120" }), p.request as never),
      );
    // Without doubt it is, as before, but not by an extra username: nobody has been asked about that.
    script = [pause];
    await assert.rejects(client.getEntity("@another"), /paused/);
    await service.getMessages("@newshub", 5);
    assert.deepEqual(read, ["1"]);
    internals.deeperDialogEntities = async () => ({
      entities: [user(1, "primary1", { usernames: active("extra") })],
    });
    await assert.rejects(service.getMessages("@extra", 5), /paused/);
    // Nor if the news about it comes while the list is being read.
    internals.deeperDialogEntities = async () => {
      learns(contacts(user(3, "fresh")));
      learns(contacts(user(2, "fresh")));
      return { entities: [user(3, "fresh")] };
    };
    await assert.rejects(service.getMessages("@fresh", 5), /paused/);
    // Nor after the username was seen leaving that chat.
    learns(contacts(user(5, "leaving")));
    learns(contacts(user(5, "stayed"), user(6, "primary6", { usernames: active("leaving") })));
    internals.deeperDialogEntities = async () => ({ entities: [user(5, "leaving")] });
    await assert.rejects(service.getMessages("@leaving", 5), /paused/);
    // Even if it had become an extra one there first.
    learns(contacts(user(7, "extra7")));
    learns(contacts(user(7, "primary7", { usernames: active("extra7") })));
    learns(contacts(user(7, "primary7"), user(8, "primary8", { usernames: active("extra7") })));
    internals.deeperDialogEntities = async () => ({ entities: [user(7, "extra7")] });
    await assert.rejects(service.getMessages("@extra7", 5), /paused/);
    internals.deeperDialogEntities = async () => ({ entities: [user(1, "newshub")] });

    (inner().usernames as unknown as { pausedUntil: number }).pausedUntil = 0;
    read = [];
    const held: Pending[] = [];
    script = [(p) => held.push(p), pause];
    const asking = refused(client.getEntity("@newshub"));
    while (held.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(client.getEntity("@another"), /paused/);
    // It is still being asked for, then has left its chat.
    await assert.rejects(service.getMessages("@newshub", 5), /paused/);
    held[0].resolve(was());
    learns(contacts(user(1, "archive")));
    await asking;
    for (const ref of ["@newshub", "newshub"]) await assert.rejects(service.getMessages(ref, 5), /paused/);
    assert.deepEqual(read, []);
  });

  it("a chat seen only inside of an invite is not read by its username", async () => {
    const usernames = active("newshub");
    for (const card of [user(1, "newshub"), user(1, undefined, { usernames })]) {
      for (const answer of [
        new Api.ChatInvite({
          title: "Group",
          photo: new Api.PhotoEmpty({ id: bigInt(0) }),
          participantsCount: 1,
          participants: [card],
          color: 0,
        }),
        new Api.messages.InvitedUsers({
          updates: new Api.Updates({ updates: [], users: [card], chats: [], date: 0, seq: 0 }),
          missingInvitees: [],
        }),
      ]) {
        [read, asked] = [[], []];
        inner().usernames.known.clear();
        learns(contacts(user(2)));
        learns(answer);
        await service.getMessages("@newshub", 5);
        assert.deepEqual([read, asked.length], [["2"], 1]);
      }
    }
  });
});
