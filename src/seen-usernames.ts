import { collectEntities } from "teleproto/entityCache.js";
import type { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { getInputPeer, getPeerId, parseUsername } from "teleproto/Utils.js";

export type Named = Api.User | Api.Channel;

export const isNamed = (x: unknown): x is Named => x instanceof Api.User || x instanceof Api.Channel;

const activeNames = (usernames: Api.TypeUsername[] | undefined, active = true): string[] =>
  (usernames ?? []).flatMap((u) => (Boolean(u.active) === active ? [u.username.toLowerCase()] : []));

/** The usernames an entity can be found by now. */
function usernamesOf(entity: Named): string[] {
  return [...(entity.username ? [entity.username.toLowerCase()] : []), ...activeNames(entity.usernames)];
}

export type ShownUsernames = {
  id: string;
  names: string[];
  /** The names are not all: Telegram sends a chat in part when its details do not matter. */
  partial?: boolean;
  /** Usernames the chat has, but cannot be found by any more. */
  former?: string[];
  /** News about the chat: it is closed to the account, deleted, or has just changed its usernames. */
  news?: "gone" | "renamed";
  /** From inside of an answer where teleproto does not look: it only speaks against an answer being checked. */
  inside?: boolean;
  /** The chat itself, when it was sent in full. */
  entity?: Named;
};

/**
 * What an answer of Telegram says about usernames: the chats in it with the ones they have now. A
 * chat closed to the account or a deleted user has none.
 */
export function* usernamesIn(answer: unknown): Generator<ShownUsernames> {
  const { update, updates, otherUpdates } = (answer ?? {}) as Record<string, unknown>;
  const inside = answer instanceof Api.ChatInvite ? answer.participants : Array.isArray(updates) ? undefined : updates;
  if (inside) for (const shown of usernamesIn(inside)) yield { ...shown, inside: true };
  for (const x of [update, updates, otherUpdates].flat()) {
    if (x instanceof Api.UpdateUserName) {
      yield { id: getPeerId(new Api.PeerUser({ userId: x.userId })), names: activeNames(x.usernames), news: "renamed" };
    }
  }
  // An answer can also be the user itself (account.UpdateUsername).
  for (const entity of isNamed(answer) ? [answer] : collectEntities(answer)) {
    if (entity instanceof Api.ChannelForbidden) yield { id: getPeerId(entity), names: [], news: "gone" };
    else if (entity instanceof Api.UserEmpty || (entity instanceof Api.User && entity.deleted))
      yield { id: getPeerId(new Api.PeerUser({ userId: entity.id })), names: [], news: "gone" };
    else if (isNamed(entity)) {
      const former = activeNames(entity.usernames, false);
      const shown = { id: getPeerId(entity), names: usernamesOf(entity), former };
      yield entity.min ? { ...shown, partial: true } : { ...shown, entity };
    }
  }
}

/** The username in "@name", "name" or a t.me link, as Telegram is asked for it. */
export function usernameIn(ref: string): string | undefined {
  const { username, isInvite } = parseUsername(ref);
  return isInvite ? undefined : username?.toLowerCase();
}

/**
 * How long a username seen in an answer of Telegram stands for its chat when something is sent or
 * changed. It can move to somebody else, and asking each time would use up the lookups that
 * Telegram allows a day.
 */
const FRESH_MS = 60 * 60_000;

/** Lists of members and long histories show thousands of names that nobody will ask for. */
const SEEN_MAX = 5000;

/** Without the username: errors are told apart by their text, and a username can be any word. */
export const CHANGING_HANDS = "This username is changing hands right now. Nothing was done; try again in a minute.";

type Owner = {
  id: string;
  peer: Api.TypeInputPeer;
  at: number;
  /** Telegram was asked about this username and named this chat. */
  asked: boolean;
};

/**
 * A username being asked for, with all that Telegram sends meanwhile and that may contradict the
 * answer. In whatever order: an update that came behind the answer can be processed before it.
 */
type UsernameRequest = {
  name: string;
  /** Chats shown with the username. */
  on: Set<string>;
  /** Chats shown without it. */
  off: Set<string>;
  /** Chats that are closed or deleted, or that have given the username up. */
  left: Set<string>;
  /** Telegram told somebody else that nobody has the username. */
  nobody: boolean;
  /** What to do as soon as Telegram names a chat. */
  onFound: (() => void)[];
  /** Too much has come to keep it all, so the answer may have been contradicted. */
  overflow: boolean;
};

/** Long lists of members can come while a request hangs. */
const NOTED_MAX = 5000;

function note(request: UsernameRequest, where: "on" | "off" | "left", id: string): void {
  if (request[where].size < NOTED_MAX) request[where].add(id);
  else if (!request[where].has(id)) request.overflow = true;
}

/**
 * Whose usernames Telegram has shown on one connection, and when. teleproto's session keeps them
 * without a time and, when two chats had the same one, gives the chat seen first: the former owner.
 */
export class SeenUsernames {
  private owners = new Map<string, Owner>();
  /** The same the other way round: the names in `owners` by chat. */
  private names = new Map<string, Set<string>>();
  private requests = new Set<UsernameRequest>();
  /**
   * Usernames shown on two chats, or on a chat and then without it: which of the answers is older
   * is not known until Telegram is asked.
   */
  private disputed = new Set<string>();
  /** Usernames that left their chat while being asked for. */
  private moved = new Set<string>();

  /**
   * Make a session answer by username from here. `onAnswer` gets everything Telegram sends on the
   * connection: the answers to requests and the updates that come by themselves.
   */
  attach(session: StringSession, onAnswer: (answer: unknown) => void): void {
    const keep = session.processEntities.bind(session);
    session.processEntities = (answer: unknown) => {
      this.learn(answer);
      onAnswer(answer);
      keep(answer);
    };
    session.getEntityRowsByUsername = (name: string) => {
      const peer = this.fresh(name);
      if (peer instanceof Api.InputPeerUser || peer instanceof Api.InputPeerChannel) {
        return [getPeerId(peer), peer.accessHash];
      }
      return undefined;
    };
  }

  /** The chat with this username, if Telegram has shown it recently enough to write there. */
  fresh(name: string): Api.TypeInputPeer | undefined {
    const owner = this.settled(name);
    return owner && Date.now() - owner.at < FRESH_MS ? owner.peer : undefined;
  }

  /** The chat last seen with this username, however long ago. For reading only. */
  last(name: string): Api.TypeInputPeer | undefined {
    return this.settled(name)?.peer;
  }

  /** Nothing while the username is being asked for: what has come so far is yet to be checked. */
  private settled(username: string): Owner | undefined {
    const name = username.toLowerCase();
    for (const request of this.requests) if (request.name === name) return undefined;
    return this.owners.get(name);
  }

  /**
   * Ask Telegram whose this username is. The chat in the answer need not list the username itself.
   * Fails if something that came with the answer says that the username is not there.
   */
  async ask(username: string, send: () => Promise<unknown>): Promise<unknown> {
    const name = username.toLowerCase();
    const request: UsernameRequest = {
      name,
      on: new Set(),
      off: new Set(),
      left: new Set(),
      nobody: false,
      onFound: [],
      overflow: false,
    };
    this.requests.add(request);
    try {
      const answer = await send();
      if (!(answer instanceof Api.contacts.ResolvedPeer)) return answer;
      for (const act of request.onFound) act();
      const id = getPeerId(answer.peer);
      for (const other of this.requests) if (other.name === name) note(other, "on", id);
      // Telegram sends several answers at once: let all of them be processed.
      await new Promise((resolve) => setImmediate(resolve));
      if (this.contradicted(request, answer, id)) {
        // The answer may have been learned after what contradicts it.
        this.moved.add(name);
        this.dispute(name);
        throw new Error(CHANGING_HANDS);
      }
      const entity = [...answer.users, ...answer.chats].find((x): x is Named => isNamed(x) && getPeerId(x) === id);
      if (entity && !entity.min && entity.accessHash) {
        this.disputed.delete(name);
        this.setOwner(name, id, entity, true);
      } else if (this.owners.get(name)?.id !== id) this.drop(name);
      return answer;
    } finally {
      this.requests.delete(request);
    }
  }

  /**
   * Whether this was a username on this connection, though its chat was never told: not a title then.
   * Also while an answer that names a chat for it is still being checked.
   */
  hasMoved(ref: string): boolean {
    const name = usernameIn(ref) ?? "";
    return this.moved.has(name) || [...this.requests].some((r) => r.name === name && r.on.size > 0);
  }

  /** Whether an older list of chats must not be trusted about this username. */
  inDoubt(ref: string): boolean {
    const name = usernameIn(ref) ?? "";
    return this.moved.has(name) || this.disputed.has(name) || [...this.requests].some((r) => r.name === name);
  }

  /** Do something if a request under way finds a chat with this username. */
  ifFound(ref: string, act: () => void): void {
    const name = usernameIn(ref);
    for (const request of this.requests) if (request.name === name) request.onFound.push(act);
  }

  /** Telegram says that nobody has this username. */
  forget(username: string): void {
    const name = username.toLowerCase();
    this.drop(name);
    for (const request of this.requests) if (request.name === name) request.nobody = true;
  }

  /** The chat cannot be reached the way it was: its usernames may belong to another one by now. */
  forgetChat(id: string): void {
    for (const name of [...(this.names.get(id) ?? [])]) this.drop(name);
    for (const request of this.requests) note(request, "left", id);
  }

  private contradicted(
    { name, on, off, left, nobody, overflow }: UsernameRequest,
    answer: Api.contacts.ResolvedPeer,
    id: string,
  ): boolean {
    if (nobody || overflow || [...on].some((other) => other !== id)) return true;
    // What the answer says itself, of a closed chat or one without the username, is nothing new.
    const own = [...usernamesIn(answer)].filter((shown) => shown.id === id);
    if (left.has(id) && !own.some((shown) => shown.news || shown.former?.includes(name))) return true;
    return off.has(id) && own.some((shown) => shown.names.includes(name));
  }

  private learn(answer: unknown): void {
    for (const { id, names, former, partial, news, inside, entity } of usernamesIn(answer)) {
      for (const request of this.requests) {
        if (names.includes(request.name)) note(request, "on", id);
        else if (news || former?.includes(request.name)) note(request, "left", id);
        else if (!partial) note(request, "off", id);
      }
      if (inside) continue;
      for (const name of partial ? [] : [...(this.names.get(id) ?? [])]) {
        if (!names.includes(name)) this.dispute(name);
      }
      for (const name of names) {
        const owner = this.owners.get(name);
        if (owner && owner.id !== id) this.dispute(name);
        if (!entity?.accessHash || this.disputed.has(name)) continue;
        // teleproto takes only the main username from a chat it was not asked about, and so do we.
        if (owner?.asked || name === entity.username?.toLowerCase()) this.setOwner(name, id, entity, !!owner?.asked);
        else if (owner) this.dispute(name);
      }
    }
  }

  private dispute(name: string): void {
    this.disputed.add(name);
    this.drop(name);
  }

  private setOwner(name: string, id: string, entity: Named, asked: boolean): void {
    // Inserted anew, so the map stays ordered by age.
    this.drop(name);
    // Not InputPeerSelf for the account itself: it does not say whose ID it is.
    this.owners.set(name, { id, peer: getInputPeer(entity, false), at: Date.now(), asked });
    const names = this.names.get(id);
    if (names) names.add(name);
    else this.names.set(id, new Set([name]));
    if (this.owners.size > SEEN_MAX) this.dropOldest();
  }

  /** The ones Telegram was asked about go last: they tell a late answer from a new owner. */
  private dropOldest(): void {
    for (const [name, { asked }] of this.owners) {
      if (asked) continue;
      this.drop(name);
      return;
    }
    this.drop(this.owners.keys().next().value as string);
  }

  private drop(name: string): void {
    const owner = this.owners.get(name);
    if (!owner) return;
    this.owners.delete(name);
    const names = this.names.get(owner.id);
    names?.delete(name);
    if (names?.size === 0) this.names.delete(owner.id);
  }
}
