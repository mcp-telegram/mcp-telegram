import { collectEntities } from "teleproto/entityCache.js";
import type { StringSession } from "teleproto/sessions/index.js";
import { Api } from "teleproto/tl/index.js";
import { getInputPeer, getPeerId, parseUsername } from "teleproto/Utils.js";

export type Named = Api.User | Api.Channel;

export const isNamed = (x: unknown): x is Named => x instanceof Api.User || x instanceof Api.Channel;

const activeNames = (usernames: Api.TypeUsername[] | undefined): string[] =>
  (usernames ?? []).flatMap((u) => (u.active ? [u.username.toLowerCase()] : []));

/** The usernames an entity can be found by now. */
export function usernamesOf(entity: Named): string[] {
  return [...(entity.username ? [entity.username.toLowerCase()] : []), ...activeNames(entity.usernames)];
}

export type ShownUsernames = {
  id: string;
  names: string[];
  /** The names are not all: Telegram sends a chat in part when its details do not matter. */
  partial?: boolean;
  /** The chat itself, when it was sent in full. */
  entity?: Named;
};

/**
 * What an answer of Telegram says about usernames: the chats in it with the ones they have now. A
 * chat closed to the account or a deleted user has none.
 */
export function* usernamesIn(answer: unknown): Generator<ShownUsernames> {
  const { update, updates, otherUpdates } = (answer ?? {}) as Record<string, unknown>;
  for (const x of [update, updates, otherUpdates].flat()) {
    if (x instanceof Api.UpdateUserName) {
      yield { id: getPeerId(new Api.PeerUser({ userId: x.userId })), names: activeNames(x.usernames) };
    }
  }
  // An answer can also be the user itself (account.UpdateUsername).
  for (const entity of isNamed(answer) ? [answer] : collectEntities(answer)) {
    if (entity instanceof Api.ChannelForbidden) yield { id: getPeerId(entity), names: [] };
    else if (entity instanceof Api.UserEmpty)
      yield { id: getPeerId(new Api.PeerUser({ userId: entity.id })), names: [] };
    else if (isNamed(entity)) {
      const shown = { id: getPeerId(entity), names: usernamesOf(entity) };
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

/**
 * Whose usernames Telegram has shown on one connection, and when. teleproto's session keeps them
 * without a time and, when two chats had the same one, gives the chat seen first: the former owner.
 */
export class SeenUsernames {
  private owners = new Map<string, { id: string; peer: Api.TypeInputPeer; at: number }>();
  private names = new Map<string, string[]>();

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
    const owner = this.owners.get(name.toLowerCase());
    return owner && Date.now() - owner.at < FRESH_MS ? owner.peer : undefined;
  }

  /** The chat last seen with this username, however long ago. For reading only. */
  last(name: string): Api.TypeInputPeer | undefined {
    return this.owners.get(name.toLowerCase())?.peer;
  }

  /** Telegram's answer to whose this username is. The chat in it need not list the username itself. */
  resolved(username: string, answer: unknown): void {
    if (!(answer instanceof Api.contacts.ResolvedPeer)) return;
    const name = username.toLowerCase();
    const id = getPeerId(answer.peer);
    const entity = [...answer.users, ...answer.chats].find((x): x is Named => isNamed(x) && getPeerId(x) === id);
    if (entity && !entity.min && entity.accessHash) this.setOwner(name, id, entity);
    else if (this.owners.get(name)?.id !== id) this.owners.delete(name);
  }

  /** Telegram says that nobody has this username. */
  forget(name: string): void {
    this.owners.delete(name.toLowerCase());
  }

  /** The chat cannot be reached the way it was: its usernames may belong to another one by now. */
  forgetChat(id: string): void {
    this.setNames(id, []);
  }

  private learn(answer: unknown): void {
    for (const { id, names, partial, entity } of usernamesIn(answer)) {
      if (!partial) this.setNames(id, names);
      for (const name of names) if ((this.owners.get(name)?.id ?? id) !== id) this.owners.delete(name);
      if (!entity?.accessHash) continue;
      for (const name of names) this.setOwner(name, id, entity);
    }
  }

  private setOwner(name: string, id: string, entity: Named): void {
    // Not InputPeerSelf for the account itself: it does not say whose ID it is.
    // Inserted anew, so the map stays ordered by age.
    this.owners.delete(name);
    this.owners.set(name, { id, peer: getInputPeer(entity, false), at: Date.now() });
    const names = this.names.get(id) ?? [];
    if (!names.includes(name)) this.names.set(id, [...names, name]);
    if (this.owners.size > SEEN_MAX) {
      const [oldest, owner] = this.owners.entries().next().value as [string, { id: string }];
      this.setNames(
        owner.id,
        (this.names.get(owner.id) ?? []).filter((n) => n !== oldest),
      );
      this.owners.delete(oldest);
    }
  }

  private setNames(id: string, names: string[]): void {
    for (const name of this.names.get(id) ?? []) {
      if (!names.includes(name) && this.owners.get(name)?.id === id) this.owners.delete(name);
    }
    if (names.length > 0) this.names.set(id, names);
    else this.names.delete(id);
  }
}
