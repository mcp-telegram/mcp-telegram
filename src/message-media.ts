import { Api } from "teleproto/tl/index.js";
import { type InstantViewSummary, summarizeInstantView } from "./webpage-preview.js";

/**
 * What a message holds besides its text. `title` depends on `type`: the question of a poll, the name
 * of a contact, the value of a dice, what happened in a service message. For a web page `title` and
 * `text` are Instant View content, not the author's text. `options` are poll answers or checklist items.
 */
export type MessageMediaInfo = {
  type: string;
  fileName?: string;
  size?: number;
  options?: string[];
} & InstantViewSummary;

const MEDIA_TYPE_NAMES: Record<string, string> = {
  MessageMediaContact: "contact",
  MessageMediaGeo: "location",
  MessageMediaGeoLive: "live location",
  MessageMediaVenue: "venue",
  MessageMediaPoll: "poll",
  MessageMediaDice: "dice",
  MessageMediaGame: "game",
  MessageMediaInvoice: "invoice",
  MessageMediaStory: "story",
  MessageMediaGiveaway: "giveaway",
  MessageMediaGiveawayResults: "giveaway results",
  MessageMediaPaidMedia: "paid media",
  MessageMediaUnsupported: "unsupported media",
  MessageMediaWebPage: "link preview without a file",
  MessageMediaToDo: "checklist",
  MessageMediaVideoStream: "live stream",
  WebDocument: "web document",
  WebDocumentNoProxy: "web document",
};

/** Human name of a media object without a descriptor of its own, e.g. "contact" or "poll". */
export function mediaTypeName(media: unknown): string {
  const className = (media as { className?: unknown } | null)?.className;
  if (typeof className !== "string") return "media";
  return MEDIA_TYPE_NAMES[className] ?? className.replace(/^MessageMedia/, "").toLowerCase();
}

const plainText = (text: Api.TypeTextWithEntities | undefined) =>
  (text as Api.TextWithEntities | undefined)?.text ?? "";

export function pollAnswerLabel(answer: Api.TypePollAnswer | undefined): string {
  return plainText((answer as Api.PollAnswer | undefined)?.text as Api.TypeTextWithEntities | undefined);
}

/**
 * A sticker or a GIF is a video file too, so the narrower kinds go first. The flags of the media itself
 * remain when the file is gone, e.g. a voice message that could be played once.
 */
function documentType(media: Api.MessageMediaDocument, attributes: Api.TypeDocumentAttribute[]): string {
  const video = attributes.find((a): a is Api.DocumentAttributeVideo => a instanceof Api.DocumentAttributeVideo);
  const audio = attributes.find((a): a is Api.DocumentAttributeAudio => a instanceof Api.DocumentAttributeAudio);
  if (attributes.some((a) => a instanceof Api.DocumentAttributeSticker)) return "sticker";
  if (video?.roundMessage || media.round) return "video message";
  if (attributes.some((a) => a instanceof Api.DocumentAttributeAnimated)) return "gif";
  if (audio?.voice || media.voice) return "voice";
  if (video || media.video) return "video";
  if (audio) return "audio";
  return "document";
}

function coordinates(geo: Api.TypeGeoPoint): string | undefined {
  return geo instanceof Api.GeoPoint ? `${geo.lat.toFixed(5)}, ${geo.long.toFixed(5)}` : undefined;
}

/** Short content of an attachment without a file, e.g. the name of a contact. */
function mediaTitle(media: Api.TypeMessageMedia): string | undefined {
  if (media instanceof Api.MessageMediaDice) return `${media.emoticon} ${media.value}`;
  if (media instanceof Api.MessageMediaContact) return [media.firstName, media.lastName].filter(Boolean).join(" ");
  if (media instanceof Api.MessageMediaVenue) return [media.title, media.address].filter(Boolean).join(", ");
  if (media instanceof Api.MessageMediaGeo || media instanceof Api.MessageMediaGeoLive) return coordinates(media.geo);
  if (media instanceof Api.MessageMediaGame) return media.game?.title;
  if (media instanceof Api.MessageMediaInvoice) return media.title;
  return undefined;
}

export function describeMedia(media: Api.TypeMessageMedia | undefined): MessageMediaInfo | undefined {
  if (!media || media instanceof Api.MessageMediaEmpty) return undefined;
  if (media instanceof Api.MessageMediaPhoto) return { type: "photo" };
  if (media instanceof Api.MessageMediaDocument) {
    const doc = media.document;
    if (!(doc instanceof Api.Document)) return { type: documentType(media, []) };
    const names = doc.attributes.filter(
      (a): a is Api.DocumentAttributeFilename => a instanceof Api.DocumentAttributeFilename,
    );
    return {
      type: documentType(media, doc.attributes),
      fileName: names.at(-1)?.fileName,
      size: doc.size?.toJSNumber?.() ?? Number(doc.size),
    };
  }
  // Instant View text is third-party page content: it goes here, never into the message text
  if (media instanceof Api.MessageMediaWebPage) return { type: "webpage", ...summarizeInstantView(media) };
  // One incomplete poll or checklist must not fail the whole page.
  if (media instanceof Api.MessageMediaPoll) {
    const { question, answers } = media.poll ?? {};
    return { type: "poll", title: plainText(question), options: (answers ?? []).map(pollAnswerLabel) };
  }
  if (media instanceof Api.MessageMediaToDo) {
    const { title, list } = (media.todo as Api.TodoList | undefined) ?? {};
    return {
      type: mediaTypeName(media),
      title: plainText(title),
      options: (list ?? []).map((item) => plainText((item as Api.TodoItem).title)),
    };
  }
  // Such a message usually has no text either, so without a type it would look empty.
  const title = mediaTitle(media);
  return { type: mediaTypeName(media), ...(title && { title }) };
}

/** `type` of a service message; its `title` says what happened. */
export const SERVICE = "service";

const DAY = 86_400;

function period(seconds: number): string {
  if (seconds % DAY === 0) return `${seconds / DAY} d`;
  return seconds % 3600 === 0 ? `${seconds / 3600} h` : `${seconds} s`;
}

/** Up to five user IDs, then how many more. */
function users(ids: Array<{ toString(): string }>): string {
  const shown = ids.slice(0, 5).join(", ");
  return `${ids.length === 1 ? "user" : "users"} ${shown}${ids.length > 5 ? ` and ${ids.length - 5} more` : ""}`;
}

function callTitle(action: Api.MessageActionPhoneCall, outgoing: boolean): string {
  const kind = action.video ? "video call" : "call";
  const call = `${outgoing ? "outgoing" : "incoming"} ${kind}`;
  if (action.reason instanceof Api.PhoneCallDiscardReasonMissed)
    return outgoing ? `${call}, no answer` : `missed ${kind}`;
  // Declined or already in another call: Telegram does not say which.
  if (action.reason instanceof Api.PhoneCallDiscardReasonBusy) return `${call}, busy`;
  return action.duration ? `${call}, ${action.duration} s` : call;
}

function suggestedPostTitle(action: Api.MessageActionSuggestedPostApproval): string {
  if (action.rejected) return "suggested post rejected";
  return action.balanceTooLow ? "suggested post approved, but the balance is too low" : "suggested post approved";
}

function topicEditTitle(action: Api.MessageActionTopicEdit): string {
  const changes: string[] = [];
  if (action.title) changes.push(`renamed to "${action.title}"`);
  if (typeof action.closed === "boolean") changes.push(action.closed ? "closed" : "reopened");
  if (typeof action.hidden === "boolean") changes.push(action.hidden ? "hidden" : "shown");
  if (action.iconEmojiId != null) changes.push("icon changed");
  return `topic ${changes.join(", ") || "edited"}`;
}

/** Flags of events that say how the matter ended. */
const OUTCOMES = [
  "accepted",
  "declined",
  "rejected",
  "cancelled",
  "expired",
  "settled",
  "missed",
  "unclaimed",
  "refunded",
  "converted",
];

/** What happened in a service message, in a few words. */
function eventTitle(message: Api.MessageService): string {
  const action = message.action;
  const by = message.fromId instanceof Api.PeerUser ? message.fromId.userId.toString() : undefined;
  if (action instanceof Api.MessageActionChatCreate) return `group "${action.title}" created`;
  if (action instanceof Api.MessageActionChannelCreate) return `chat "${action.title}" created`;
  if (action instanceof Api.MessageActionChatEditTitle) return `chat name changed to "${action.title}"`;
  if (action instanceof Api.MessageActionChatEditPhoto) return "chat photo changed";
  if (action instanceof Api.MessageActionChatDeletePhoto) return "chat photo removed";
  if (action instanceof Api.MessageActionChatAddUser) {
    return action.users.length === 1 && action.users[0].toString() === by
      ? "joined the chat"
      : `added ${users(action.users)}`;
  }
  if (action instanceof Api.MessageActionChatDeleteUser) {
    return action.userId.toString() === by ? "left the chat" : `removed ${users([action.userId])}`;
  }
  if (action instanceof Api.MessageActionChatJoinedByLink) return "joined by an invite link";
  if (action instanceof Api.MessageActionChatJoinedByRequest) return "joined after a request";
  if (action instanceof Api.MessageActionPinMessage) {
    const target = message.replyTo instanceof Api.MessageReplyHeader ? message.replyTo.replyToMsgId : undefined;
    return target ? `pinned message #${target}` : "pinned a message";
  }
  if (action instanceof Api.MessageActionPhoneCall) return callTitle(action, Boolean(message.out));
  if (action instanceof Api.MessageActionGroupCall) {
    // A call that lasted no whole second has zero here, a started one has nothing.
    return action.duration != null ? `video chat ended, ${action.duration} s` : "video chat started";
  }
  if (action instanceof Api.MessageActionGroupCallScheduled) {
    return `video chat scheduled for ${new Date(action.scheduleDate * 1000).toISOString()}`;
  }
  if (action instanceof Api.MessageActionInviteToGroupCall) return `invited ${users(action.users)} to the video chat`;
  if (action instanceof Api.MessageActionSetMessagesTTL) {
    return action.period ? `auto-delete set to ${period(action.period)}` : "auto-delete turned off";
  }
  if (action instanceof Api.MessageActionTopicCreate) return `topic "${action.title}" created`;
  if (action instanceof Api.MessageActionTopicEdit) return topicEditTitle(action);
  if (action instanceof Api.MessageActionGiveawayLaunch) return "giveaway started";
  if (action instanceof Api.MessageActionGiveawayResults) return `giveaway ended, winners: ${action.winnersCount}`;
  if (action instanceof Api.MessageActionBoostApply) return `boosted the chat, boosts: ${action.boosts}`;
  if (action instanceof Api.MessageActionContactSignUp) return "joined Telegram";
  if (action instanceof Api.MessageActionScreenshotTaken) return "took a screenshot";
  if (action instanceof Api.MessageActionChatMigrateTo || action instanceof Api.MessageActionChannelMigrateFrom) {
    return "group upgraded to a supergroup";
  }
  if (action instanceof Api.MessageActionSuggestedPostApproval) return suggestedPostTitle(action);
  if (action instanceof Api.MessageActionNoForwardsToggle) {
    return `forwarding and saving ${action.newValue ? "forbidden" : "allowed"}`;
  }
  if (action instanceof Api.MessageActionCustomAction) return action.message;
  if (action instanceof Api.MessageActionTodoCompletions) {
    const parts = [
      action.completed.length && `${action.completed.length} done`,
      action.incompleted.length && `${action.incompleted.length} reopened`,
    ].filter(Boolean);
    return `checklist items: ${parts.join(", ") || "none changed"}`;
  }
  if (action instanceof Api.MessageActionStarGiftPurchaseOfferDeclined && action.expired) {
    return "star gift purchase offer expired";
  }
  // MessageActionGiftPremium -> "gift premium"; an outcome is added, for the name alone may tell the opposite.
  const name = (action?.className ?? "").replace(/^MessageAction/, "");
  const outcome = OUTCOMES.filter((flag) => (action as unknown as Record<string, unknown>)?.[flag] === true);
  const text = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase() || "unknown event";
  return outcome.length ? `${text} (${outcome.join(", ")})` : text;
}

/**
 * Attachment of a message, or the event of a service one, which has no text and would look empty. An
 * object Telegram sent incomplete is named only by its kind: one entry must not fail the whole page.
 */
export function describeContent(message: Api.TypeMessage): MessageMediaInfo | undefined {
  if (message instanceof Api.MessageService) {
    try {
      return { type: SERVICE, title: eventTitle(message) };
    } catch {
      return { type: SERVICE, title: "unknown event" };
    }
  }
  // Kept in the list: its number may be the only one to continue the reading from.
  if (message instanceof Api.MessageEmpty) return { type: "deleted message" };
  if (!(message instanceof Api.Message)) return undefined;
  try {
    return describeMedia(message.media);
  } catch {
    return { type: mediaTypeName(message.media) };
  }
}
