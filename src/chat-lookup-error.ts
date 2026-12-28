/**
 * The final word on a chat reference: nothing was done, and asking again changes nothing. Its text
 * quotes references and chat titles, so it is told by its class: a title may contain "network" or
 * "flood_wait_1", and a retry could find a chat the user was never asked about.
 */
export class ChatLookupError extends Error {}

/** Some chats come close, and which one is meant is up to the user. */
export class AmbiguousChatError extends ChatLookupError {}
