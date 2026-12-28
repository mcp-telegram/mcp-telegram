import assert from "node:assert";
import { describe, it } from "node:test";
import bigInt from "big-integer";
import { BinaryReader } from "teleproto/extensions/BinaryReader.js";
import { Api } from "teleproto/tl/index.js";
import { extractPeerId, extractPollMediaFromUpdates, summarizePoll, TelegramService } from "../telegram-client.js";

// ─── Mock helpers ─────────────────────────────────────────────────────────────

interface Internals {
  client: unknown;
  connected: boolean;
}

type FakeInvoke = (req: unknown) => unknown;

function makeService(
  invocations: unknown[],
  invoke: FakeInvoke,
  getMessages?: (peer: unknown, opts: unknown) => unknown,
): TelegramService {
  const fakeClient = {
    invoke: async (req: unknown) => {
      invocations.push(req);
      return invoke(req);
    },
    getMessages: async (peer: unknown, opts: unknown) => {
      if (getMessages) return getMessages(peer, opts);
      return [];
    },
  };
  const service = new TelegramService(1, "hash");
  const internals = service as unknown as Internals;
  internals.client = fakeClient;
  internals.connected = true;
  return service;
}

function pollMessage(poll: Api.Poll): Api.Message {
  return new Api.Message({
    id: 42,
    peerId: new Api.PeerChannel({ channelId: bigInt(100) }),
    date: 0,
    media: new Api.MessageMediaPoll({ poll }),
    message: "",
  } as ConstructorParameters<typeof Api.Message>[0]);
}

// Build minimal poll objects for testing
function makePoll(opts: {
  question?: string;
  answers?: string[];
  closed?: boolean;
  quiz?: boolean;
  multipleChoice?: boolean;
}): Api.Poll {
  const answers = (opts.answers ?? ["A", "B"]).map(
    (text, i) =>
      new Api.PollAnswer({
        text: new Api.TextWithEntities({ text, entities: [] }),
        option: Buffer.from([i]),
      }),
  );
  return new Api.Poll({
    id: bigInt(1),
    question: new Api.TextWithEntities({ text: opts.question ?? "Test?", entities: [] }),
    answers,
    closed: opts.closed ?? false,
    quiz: opts.quiz ?? false,
    multipleChoice: opts.multipleChoice ?? false,
  });
}

function makeResults(
  votes: Array<{ option: number; voters: number; chosen?: boolean; correct?: boolean }>,
  total: number,
): Api.PollResults {
  return new Api.PollResults({
    results: votes.map(
      (v) =>
        new Api.PollAnswerVoters({
          option: Buffer.from([v.option]),
          voters: v.voters,
          chosen: v.chosen ?? false,
          correct: v.correct ?? false,
        }),
    ),
    totalVoters: total,
  });
}

// ─── summarizePoll ────────────────────────────────────────────────────────────

describe("createPoll", () => {
  function setup() {
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () =>
        new Api.Updates({
          updates: [new Api.UpdateMessageID({ id: 77, randomId: bigInt(1) })],
          users: [],
          chats: [],
          date: 0,
          seq: 0,
        }),
    );
    const { client } = service as unknown as { client: Record<string, unknown> };
    client.getInputEntity = async () => new Api.InputPeerSelf();
    return { service, invocations };
  }

  it("sends a quiz the way the official clients do", async () => {
    const { service, invocations } = setup();
    assert.equal(await service.createPoll("me", "2 + 2?", ["3", "4"], { quiz: true, correctAnswer: 1 }), 77);

    const media = (invocations[0] as Api.messages.SendMedia).media as Api.InputMediaPoll;
    assert.equal(media.poll.quiz, true);
    assert.deepEqual(media.correctAnswers, [1]);
    // Telegram answers QUIZ_CORRECT_ANSWER_INVALID to PollAnswer, whatever the index.
    assert.ok(media.poll.answers.every((a) => a instanceof Api.InputPollAnswer));
    // The request survives a round trip through the wire format.
    const sent = new BinaryReader(media.getBytes()).tgReadObject() as Api.InputMediaPoll;
    assert.deepEqual(sent.correctAnswers, [1]);
    assert.deepEqual(
      sent.poll.answers.map((a) => (a.text as Api.TextWithEntities).text),
      ["3", "4"],
    );
  });

  it("leaves the correct answer out of an ordinary poll", async () => {
    const { service, invocations } = setup();
    await service.createPoll("me", "Tea?", ["Yes", "No"], { correctAnswer: 0 });
    const media = (invocations[0] as Api.messages.SendMedia).media as Api.InputMediaPoll;
    assert.equal(media.correctAnswers, undefined);
  });

  it("refuses a quiz without a valid correct answer before asking Telegram", async () => {
    const { service, invocations } = setup();
    for (const correctAnswer of [undefined, -1, 2, 0.5]) {
      await assert.rejects(service.createPoll("me", "Q", ["a", "b"], { quiz: true, correctAnswer }), /0 to 1/);
    }
    assert.equal(invocations.length, 0);
  });
});

describe("summarizePoll", () => {
  it("returns basic poll summary with percentages", () => {
    const poll = makePoll({ question: "Favourite?", answers: ["A", "B", "C"] });
    const results = makeResults(
      [
        { option: 0, voters: 5, chosen: true },
        { option: 1, voters: 3 },
        { option: 2, voters: 2 },
      ],
      10,
    );
    const summary = summarizePoll(poll, results);
    assert.strictEqual(summary.question, "Favourite?");
    assert.strictEqual(summary.isClosed, false);
    assert.strictEqual(summary.isQuiz, false);
    assert.strictEqual(summary.isMulti, false);
    assert.strictEqual(summary.totalVoters, 10);
    assert.strictEqual(summary.options.length, 3);
    assert.strictEqual(summary.options[0].text, "A");
    assert.strictEqual(summary.options[0].votes, 5);
    assert.strictEqual(summary.options[0].percent, 50);
    assert.strictEqual(summary.options[0].chosen, true);
    assert.strictEqual(summary.options[1].votes, 3);
    assert.strictEqual(summary.options[1].percent, 30);
  });

  it("marks correct answer in quiz poll", () => {
    const poll = makePoll({ answers: ["Yes", "No"], quiz: true });
    const results = makeResults(
      [
        { option: 0, voters: 7, correct: true },
        { option: 1, voters: 3 },
      ],
      10,
    );
    const summary = summarizePoll(poll, results);
    assert.strictEqual(summary.isQuiz, true);
    assert.strictEqual(summary.options[0].correct, true);
    assert.strictEqual(summary.options[1].correct, false);
  });

  it("sets isMulti for multi-choice poll", () => {
    const poll = makePoll({ answers: ["X", "Y"], multipleChoice: true });
    const summary = summarizePoll(poll);
    assert.strictEqual(summary.isMulti, true);
  });

  it("returns percent=0 when no voters (no division by zero)", () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const results = makeResults(
      [
        { option: 0, voters: 0 },
        { option: 1, voters: 0 },
      ],
      0,
    );
    const summary = summarizePoll(poll, results);
    assert.strictEqual(summary.totalVoters, 0);
    assert.strictEqual(summary.options[0].percent, 0);
    assert.strictEqual(summary.options[1].percent, 0);
  });

  it("returns 0 voters when no results provided", () => {
    const poll = makePoll({ answers: ["A"] });
    const summary = summarizePoll(poll);
    assert.strictEqual(summary.totalVoters, 0);
    assert.strictEqual(summary.options[0].votes, 0);
    assert.strictEqual(summary.options[0].percent, 0);
  });

  it("marks closed poll as isClosed=true", () => {
    const poll = makePoll({ closed: true });
    const summary = summarizePoll(poll);
    assert.strictEqual(summary.isClosed, true);
  });

  it("correct is undefined for non-quiz poll", () => {
    const poll = makePoll({ answers: ["A"], quiz: false });
    const results = makeResults([{ option: 0, voters: 1 }], 1);
    const summary = summarizePoll(poll, results);
    assert.strictEqual(summary.options[0].correct, undefined);
  });
});

// ─── extractPollMediaFromUpdates ──────────────────────────────────────────────

describe("extractPollMediaFromUpdates", () => {
  it("returns poll+results from Updates with UpdateMessagePoll", () => {
    const poll = makePoll({ question: "Q?" });
    const results = makeResults([{ option: 0, voters: 2 }], 2);
    const updates = new Api.Updates({
      updates: [new Api.UpdateMessagePoll({ pollId: bigInt(1), poll, results })],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });
    const out = extractPollMediaFromUpdates(updates);
    assert.ok(out);
    assert.strictEqual((out.poll.question as Api.TextWithEntities).text, "Q?");
    assert.ok(out.results);
  });

  it("returns null when no UpdateMessagePoll in updates", () => {
    const updates = new Api.Updates({
      updates: [new Api.UpdateMessageID({ id: 1, randomId: bigInt(0) })],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });
    const out = extractPollMediaFromUpdates(updates);
    assert.strictEqual(out, null);
  });

  it("handles UpdatesCombined", () => {
    const poll = makePoll({ question: "Combined?" });
    const results = makeResults([], 0);
    const updates = new Api.UpdatesCombined({
      updates: [new Api.UpdateMessagePoll({ pollId: bigInt(2), poll, results })],
      users: [],
      chats: [],
      date: 0,
      seqStart: 1,
      seq: 2,
    });
    const out = extractPollMediaFromUpdates(updates);
    assert.ok(out);
    assert.strictEqual((out.poll.question as Api.TextWithEntities).text, "Combined?");
  });
});

// ─── extractPeerId ────────────────────────────────────────────────────────────

describe("extractPeerId", () => {
  it("extracts userId for PeerUser", () => {
    const peer = new Api.PeerUser({ userId: bigInt(123) });
    assert.strictEqual(extractPeerId(peer), "123");
  });

  it("extracts chatId for PeerChat", () => {
    const peer = new Api.PeerChat({ chatId: bigInt(456) });
    assert.strictEqual(extractPeerId(peer), "-456");
  });

  it("extracts channelId for PeerChannel", () => {
    const peer = new Api.PeerChannel({ channelId: bigInt(789) });
    assert.strictEqual(extractPeerId(peer), "-100789");
  });
});

// ─── TelegramService.sendPollVote ─────────────────────────────────────────────

describe("TelegramService.sendPollVote", () => {
  it("calls SendVote with correct options bytes", async () => {
    const invocations: unknown[] = [];
    const poll = makePoll({ answers: ["Yes", "No"] });
    const results = makeResults([{ option: 0, voters: 1, chosen: true }], 1);
    const updates = new Api.Updates({
      updates: [new Api.UpdateMessagePoll({ pollId: bigInt(1), poll, results })],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });
    const service = makeService(
      invocations,
      () => updates,
      () => [pollMessage(poll)],
    );
    const result = await service.sendPollVote("@chat", 42, [0]);
    assert.strictEqual(result.totalVoters, 1);
    assert.deepStrictEqual(result.chosenLabels, ["Yes"]);
    assert.strictEqual(result.isRetracted, false);
    const req = invocations[0] as { className: string; options: Buffer[] };
    assert.strictEqual(req.className, "messages.SendVote");
    assert.strictEqual(req.options.length, 1);
    assert.strictEqual(req.options[0][0], 0);
  });

  it("sends empty options array to retract vote", async () => {
    const invocations: unknown[] = [];
    const updates = new Api.Updates({
      updates: [],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });
    const service = makeService(
      invocations,
      () => updates,
      () => [pollMessage(makePoll({}))],
    );
    const result = await service.sendPollVote("@chat", 10, []);
    assert.strictEqual(result.isRetracted, true);
    assert.deepStrictEqual(result.chosenLabels, []);
    const req = invocations[0] as { className: string; options: unknown[] };
    assert.strictEqual(req.options.length, 0);
  });
});

describe("poll options are the poll's own bytes, not positions", () => {
  // Answer B sits first but carries option 0x01; A carries 0x00 (a shuffled or third-party poll).
  const shuffled = new Api.Poll({
    id: bigInt(7),
    question: new Api.TextWithEntities({ text: "Pick", entities: [] }),
    answers: [
      new Api.PollAnswer({ text: new Api.TextWithEntities({ text: "B", entities: [] }), option: Buffer.from([1]) }),
      new Api.PollAnswer({ text: new Api.TextWithEntities({ text: "A", entities: [] }), option: Buffer.from([0]) }),
    ],
    hash: bigInt(0),
  } as ConstructorParameters<typeof Api.Poll>[0]);

  it("votes for the answer shown at that position", async () => {
    const invocations: unknown[] = [];
    const empty = new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 });
    const service = makeService(
      invocations,
      () => empty,
      () => [pollMessage(shuffled)],
    );
    const result = await service.sendPollVote("@chat", 42, [0]);
    const req = invocations.at(-1) as { options: Buffer[] };
    assert.deepStrictEqual(
      req.options.map((o) => Buffer.from(o).toString("hex")),
      ["01"],
    );
    assert.deepStrictEqual(result.chosenLabels, ["B"]);
  });

  it("keeps the first choice when the vote is retried after a timeout", async () => {
    // The retry must not re-read the poll: here a reshuffled C, A, B would turn position 0 into C.
    const reshuffled = new Api.Poll({
      id: bigInt(7),
      question: new Api.TextWithEntities({ text: "Pick", entities: [] }),
      answers: [
        new Api.PollAnswer({ text: new Api.TextWithEntities({ text: "C", entities: [] }), option: Buffer.from([2]) }),
        ...shuffled.answers,
      ],
      hash: bigInt(1),
    } as ConstructorParameters<typeof Api.Poll>[0]);
    let reads = 0;
    let sends = 0;
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () => {
        sends++;
        if (sends === 1) throw new Error("ETIMEDOUT");
        return new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 });
      },
      () => [pollMessage(reads++ === 0 ? shuffled : reshuffled)],
    );
    const result = await service.sendPollVote("@chat", 42, [0]);
    const votes = invocations.filter((r) => r instanceof Api.messages.SendVote) as Api.messages.SendVote[];
    assert.strictEqual(votes.length, 2);
    for (const v of votes) assert.strictEqual(Buffer.from(v.options[0]).toString("hex"), "01");
    assert.deepStrictEqual(result.chosenLabels, ["B"]);
  });

  it("reports the total of this poll when the answer carries several polls", async () => {
    const updates = new Api.Updates({
      updates: [
        new Api.UpdateMessagePoll({ pollId: bigInt(8), results: makeResults([], 99) }),
        new Api.UpdateMessagePoll({ pollId: bigInt(7), results: makeResults([], 3) }),
      ],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });
    const service = makeService(
      [],
      () => updates,
      () => [pollMessage(shuffled)],
    );
    assert.strictEqual((await service.sendPollVote("@chat", 42, [0])).totalVoters, 3);
  });

  it("rejects a position outside the poll before sending a vote", async () => {
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () => undefined,
      () => [pollMessage(shuffled)],
    );
    await assert.rejects(service.sendPollVote("@chat", 42, [2]), /out of range: the poll has 2 options/);
    assert.strictEqual(invocations.length, 0);
  });

  const noVotes = new Api.messages.VotesList({ count: 0, votes: [], chats: [], users: [] } as never);
  const answer = (text: string, option: number) =>
    new Api.PollAnswer({ text: new Api.TextWithEntities({ text, entities: [] }), option: Buffer.from([option]) });
  const pollOf = (answers: Api.PollAnswer[], publicVoters = true) =>
    new Api.Poll({
      id: bigInt(7),
      question: new Api.TextWithEntities({ text: "Pick", entities: [] }),
      answers,
      publicVoters,
      hash: bigInt(0),
    } as ConstructorParameters<typeof Api.Poll>[0]);
  const empty = new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 });
  const vote = async (poll: Api.Poll, indexes: number[], ids?: string[]) => {
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () => empty,
      () => [pollMessage(poll)],
    );
    const result = await service.sendPollVote("@chat", 42, indexes, ids).catch((e: Error) => e);
    const sent = (invocations.at(-1) as { options?: Buffer[] } | undefined)?.options;
    return { result, sent: sent?.map((o) => Buffer.from(o).toString("hex")) };
  };

  it("get-poll-results names each option by the ID a vote takes", () => {
    assert.deepStrictEqual(
      summarizePoll(shuffled).options.map((o) => [o.index, o.id, o.text]),
      [
        [0, "01", "B"],
        [1, "00", "A"],
      ],
    );
  });

  it("a vote by ID goes to the answer that was read, though its position has changed", async () => {
    // Read as [A, B, C]; then A was deleted, so position 1 is C now.
    const now = pollOf([answer("B", 1), answer("C", 2)]);
    const byId = await vote(now, [1], ["01"]);
    assert.deepStrictEqual(byId.sent, ["01"]);
    assert.deepStrictEqual((byId.result as { chosenLabels: string[] }).chosenLabels, ["B"]);
    assert.deepStrictEqual((await vote(now, [1])).sent, ["02"]);
    // The position itself may be gone.
    assert.deepStrictEqual((await vote(now, [2, 0], ["02", "01"])).sent, ["02", "01"]);
  });

  it("an ID is matched whatever its letter case", async () => {
    assert.deepStrictEqual((await vote(pollOf([answer("K", 0xab)]), [0], ["AB"])).sent, ["ab"]);
  });

  it("does not vote for an option that is gone, nor when the two lists differ in length", async () => {
    const gone = await vote(pollOf([answer("B", 1)]), [0], ["00"]);
    assert.match((gone.result as Error).message, /no option with ID 00/);
    assert.strictEqual(gone.sent, undefined);
    // An empty list of options retracts the vote.
    for (const [indexes, ids] of [
      [[], ["01"]],
      [[0], []],
      [[0, 1], ["01"]],
    ] as [number[], string[]][]) {
      const { result, sent } = await vote(shuffled, indexes, ids);
      assert.match((result as Error).message, /same options as optionIndexes/);
      assert.strictEqual(sent, undefined);
    }
    assert.deepStrictEqual((await vote(shuffled, [], [])).sent, []);
  });

  it("filters voters by the answer's option bytes, by ID first", async () => {
    const poll = pollOf([answer("B", 1), answer("A", 0)]);
    for (const [filter, option] of [
      [{ optionIndex: 1 }, "00"],
      [{ optionId: "01" }, "01"],
      [{ optionIndex: 1, optionId: "01" }, "01"],
      [{}, undefined],
    ] as const) {
      const invocations: unknown[] = [];
      const service = makeService(
        invocations,
        () => noVotes,
        () => [pollMessage(poll)],
      );
      await service.getPollVoters("@chat", 42, filter);
      const sent = (invocations.at(-1) as { option?: Buffer }).option;
      assert.strictEqual(sent && Buffer.from(sent).toString("hex"), option);
    }
  });

  it("says what each voter chose, in words", async () => {
    const poll = pollOf([answer("Yes", 0x30), answer("No", 0x31)]);
    const peer = new Api.PeerUser({ userId: bigInt(5) });
    const list = new Api.messages.VotesList({
      count: 4,
      votes: [
        new Api.MessagePeerVote({ peer, option: Buffer.from([0x31]), date: 1 }),
        new Api.MessagePeerVoteMultiple({ peer, options: [Buffer.from([0x30]), Buffer.from([0x31])], date: 2 }),
        // An option deleted since: only its ID is left.
        new Api.MessagePeerVote({ peer, option: Buffer.from([0x39]), date: 3 }),
        new Api.MessagePeerVoteInputOption({ peer, date: 4 }),
      ],
      nextOffset: null,
      chats: [],
      users: [],
    } as never);
    const read = async (filter: { optionId?: string }) => {
      const service = makeService(
        [],
        () => list,
        () => [pollMessage(poll)],
      );
      const page = await service.getPollVoters("@chat", 42, filter);
      // Deserialized, an absent offset is null, and the tool takes only a string back.
      assert.strictEqual(page.nextOffset, undefined);
      return page.voters.map((v) => [v.options, v.optionLabels]);
    };
    const all = [
      [["31"], ["No"]],
      [
        ["30", "31"],
        ["Yes", "No"],
      ],
      [["39"], ["39"]],
    ];
    assert.deepStrictEqual(await read({}), [...all, [[], []]]);
    // Asked about one option, Telegram leaves it out of the votes.
    assert.deepStrictEqual(await read({ optionId: "30" }), [...all, [["30"], ["Yes"]]]);
  });

  it("says that a poll is anonymous instead of passing on MSG_ID_INVALID", async () => {
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () => noVotes,
      () => [pollMessage(pollOf([answer("A", 0)], false))],
    );
    await assert.rejects(service.getPollVoters("@chat", 42), /poll is anonymous/);
    assert.strictEqual(invocations.length, 0);
  });
});

describe("hidden poll results", () => {
  it("flags withheld counts instead of passing them off as zero", () => {
    const poll = makePoll({ answers: ["A", "B"] });
    poll.hideResultsUntilClose = true;
    const results = new Api.PollResults({
      results: [new Api.PollAnswerVoters({ option: Buffer.from([0]), chosen: true })],
      totalVoters: 3,
    } as ConstructorParameters<typeof Api.PollResults>[0]);
    const summary = summarizePoll(poll, results);
    assert.strictEqual(summary.resultsHidden, true);
    assert.strictEqual(summary.options[0].chosen, true);
  });

  it("a total without per-option counts is not a poll where everyone got zero", () => {
    // What the server sends to someone who has not voted: 618,953 votes, no counts.
    const results = new Api.PollResults({ totalVoters: 618_953 });
    const open = summarizePoll(makePoll({ quiz: true }), results);
    assert.strictEqual(open.resultsHidden, true);
    assert.strictEqual(open.resultsHiddenReason, "until_voted");
    assert.strictEqual(open.totalVoters, 618_953);
    assert.deepStrictEqual(
      open.options.map((o) => o.correct),
      [undefined, undefined],
    );
    const closed = summarizePoll(makePoll({ closed: true }), results);
    assert.strictEqual(closed.resultsHidden, true);
    assert.strictEqual(closed.resultsHiddenReason, undefined);
    // Nobody has voted yet: nothing is withheld.
    const none = summarizePoll(makePoll({}), new Api.PollResults({ totalVoters: 0 }));
    assert.strictEqual(none.resultsHidden, undefined);
  });

  it("a quiz tells which answers are wrong only when the right one is known", () => {
    const quiz = makePoll({ quiz: true });
    const correct = (results?: Api.PollResults) => summarizePoll(quiz, results).options.map((o) => o.correct);
    const unknown = [undefined, undefined];
    assert.deepStrictEqual(correct(), unknown);
    assert.deepStrictEqual(correct(new Api.PollResults({ totalVoters: 0 })), unknown);
    // Counts without the key: a deserialized flag that was not set reads false.
    const counts = [
      { option: 0, voters: 1 },
      { option: 1, voters: 2 },
    ];
    assert.deepStrictEqual(correct(makeResults(counts, 3)), unknown);
    assert.deepStrictEqual(correct(makeResults([counts[0], { ...counts[1], correct: true }], 3)), [false, true]);
    // The right answer is no longer among the options.
    assert.deepStrictEqual(correct(makeResults([...counts, { option: 2, voters: 1, correct: true }], 4)), unknown);
  });

  it("does not flag an open poll with visible counts", () => {
    const summary = summarizePoll(makePoll({}), makeResults([{ option: 0, voters: 0 }], 0));
    assert.strictEqual(summary.resultsHidden, undefined);
  });
});

describe("poll updates carry results with or without the poll", () => {
  const msgWith = (poll: Api.Poll, results: Api.PollResults) =>
    new Api.Message({
      id: 42,
      peerId: new Api.PeerChannel({ channelId: bigInt(100) }),
      date: 0,
      media: new Api.MessageMediaPoll({ poll, results }),
      message: "",
    } as ConstructorParameters<typeof Api.Message>[0]);
  const short = (update: Api.UpdateMessagePoll) => new Api.UpdateShort({ update, date: 0 });

  it("getPollResults takes the updated poll together with its results", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const updated = makePoll({ answers: ["A", "B", "C"], closed: true });
    const fresh = makeResults(
      [
        { option: 0, voters: 1 },
        { option: 1, voters: 1 },
        { option: 2, voters: 1 },
      ],
      3,
    );
    const service = makeService(
      [],
      () => short(new Api.UpdateMessagePoll({ pollId: poll.id, poll: updated, results: fresh })),
      () => [msgWith(poll, makeResults([], 0))],
    );
    const summary = await service.getPollResults("@chat", 42);
    assert.strictEqual(summary.options.length, 3);
    assert.strictEqual(summary.isClosed, true);
    assert.strictEqual(summary.resultsHidden, undefined);
  });

  it("a min update refreshes counts but keeps the user's own vote mark", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const snapshot = makeResults([{ option: 0, voters: 2, chosen: true }], 2);
    const min = new Api.PollResults({
      min: true,
      totalVoters: 3,
      results: [new Api.PollAnswerVoters({ option: Buffer.from([0]), voters: 3 } as never)],
    } as never);
    const service = makeService(
      [],
      () => short(new Api.UpdateMessagePoll({ pollId: poll.id, results: min })),
      () => [msgWith(poll, snapshot)],
    );
    const summary = await service.getPollResults("@chat", 42);
    assert.strictEqual(summary.totalVoters, 3);
    assert.strictEqual(summary.options[0].votes, 3);
    assert.strictEqual(summary.options[0].chosen, true);
  });

  it("a min update without a results vector keeps the snapshot's counts", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const snapshot = makeResults([{ option: 1, voters: 2, chosen: true }], 2);
    const min = new Api.PollResults({ min: true, totalVoters: 3 } as never);
    const service = makeService(
      [],
      () => short(new Api.UpdateMessagePoll({ pollId: poll.id, results: min })),
      () => [msgWith(poll, snapshot)],
    );
    const summary = await service.getPollResults("@chat", 42);
    assert.strictEqual(summary.options[1].votes, 2);
    assert.strictEqual(summary.options[1].chosen, true);
  });

  it("takes the newer total when the snapshot holds nothing else", async () => {
    // Not voted yet: the message had no votes, and since then three people have voted.
    const poll = makePoll({ answers: ["A", "B"] });
    for (const min of [{ totalVoters: 3 }, { totalVoters: 3, results: [] }]) {
      const service = makeService(
        [],
        () =>
          short(new Api.UpdateMessagePoll({ pollId: poll.id, results: new Api.PollResults({ min: true, ...min }) })),
        () => [msgWith(poll, new Api.PollResults({ totalVoters: 0 }))],
      );
      const summary = await service.getPollResults("@chat", 42);
      assert.deepStrictEqual(
        [summary.totalVoters, summary.resultsHidden, summary.resultsHiddenReason],
        [3, true, "until_voted"],
      );
    }
  });

  it("never pairs old per-option counts with a new total from a partial min update", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const snapshot = makeResults([{ option: 0, voters: 3, chosen: true }], 3);
    for (const min of [
      new Api.PollResults({ min: true, totalVoters: 1 } as never),
      new Api.PollResults({ min: true, totalVoters: 1, results: [] } as never),
      new Api.PollResults({
        min: true,
        results: [new Api.PollAnswerVoters({ option: Buffer.from([0]), voters: 9 } as never)],
      } as never),
    ]) {
      const service = makeService(
        [],
        () => short(new Api.UpdateMessagePoll({ pollId: poll.id, results: min })),
        () => [msgWith(poll, snapshot)],
      );
      const summary = await service.getPollResults("@chat", 42);
      assert.strictEqual(summary.totalVoters, 3);
      assert.strictEqual(summary.options[0].votes, 3);
      assert.strictEqual(summary.options[0].percent, 100);
      assert.strictEqual(summary.options[0].chosen, true);
    }
  });

  it("applies a new poll together with its total, and not without one", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    poll.hideResultsUntilClose = true;
    const closed = makePoll({ answers: ["A", "B"], closed: true });
    const read = async (min: { totalVoters?: number }, snapshot: Api.PollResults) => {
      const results = new Api.PollResults({ min: true, ...min });
      const service = makeService(
        [],
        () => short(new Api.UpdateMessagePoll({ pollId: poll.id, poll: closed, results })),
        () => [msgWith(poll, snapshot)],
      );
      const s = await service.getPollResults("@chat", 42);
      return [s.isClosed, s.totalVoters, s.resultsHidden, s.resultsHiddenReason];
    };
    const bare = new Api.PollResults({ totalVoters: 3 });
    // Closed now, with the counts still unknown.
    assert.deepStrictEqual(await read({ totalVoters: 4 }, bare), [true, 4, true, undefined]);
    assert.deepStrictEqual(await read({}, bare), [false, 3, true, "until_closed"]);
    // Old counts never go with a new poll or a new total.
    const counted = makeResults([{ option: 0, voters: 3, chosen: true }], 3);
    assert.deepStrictEqual(await read({ totalVoters: 4 }, counted), [false, 3, true, "until_closed"]);
  });

  it("getPollResults ignores an update for another poll", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const other = makeResults([{ option: 0, voters: 9 }], 9);
    const service = makeService(
      [],
      () => short(new Api.UpdateMessagePoll({ pollId: bigInt(999), results: other })),
      () => [msgWith(poll, makeResults([{ option: 0, voters: 1 }], 1))],
    );
    assert.strictEqual((await service.getPollResults("@chat", 42)).totalVoters, 1);
  });

  it("treats a deserialized absent voter count (null) as hidden", () => {
    const answer = new BinaryReader(
      new Api.PollAnswerVoters({ option: Buffer.from([0]), chosen: true } as never).getBytes(),
    ).tgReadObject() as Api.PollAnswerVoters;
    const results = new Api.PollResults({ results: [answer], totalVoters: 4 } as never);
    assert.strictEqual(summarizePoll(makePoll({}), results).resultsHidden, true);
  });

  it("sendPollVote and closePoll read totals from results sent without the poll", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const update = short(new Api.UpdateMessagePoll({ pollId: poll.id, results: makeResults([], 3) }));
    const service = makeService(
      [],
      () => update,
      () => [msgWith(poll, makeResults([], 1))],
    );
    assert.strictEqual((await service.sendPollVote("@chat", 42, [0])).totalVoters, 3);
    assert.strictEqual((await service.closePoll("@chat", 42)).totalVoters, 3);
  });
});

describe("TelegramService.getPollResults", () => {
  it("uses the fresh counts returned by GetPollResults", async () => {
    const poll = makePoll({ answers: ["A", "B"] });
    const stale = makeResults([{ option: 0, voters: 1 }], 1);
    const fresh = makeResults([{ option: 1, voters: 4 }], 4);
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () =>
        new Api.Updates({
          updates: [new Api.UpdateMessagePoll({ pollId: bigInt(1), results: fresh })],
          users: [],
          chats: [],
          date: 0,
          seq: 0,
        }),
      () => [
        new Api.Message({
          id: 42,
          peerId: new Api.PeerChannel({ channelId: bigInt(100) }),
          date: 0,
          media: new Api.MessageMediaPoll({ poll, results: stale }),
          message: "",
        } as ConstructorParameters<typeof Api.Message>[0]),
      ],
    );
    const summary = await service.getPollResults("@chat", 42);
    assert.strictEqual(summary.totalVoters, 4);
    assert.strictEqual(summary.options[1].votes, 4);
  });
});

// ─── TelegramService.closePoll ────────────────────────────────────────────────

describe("TelegramService.closePoll", () => {
  it("fetches message then edits with closed poll", async () => {
    const invocations: unknown[] = [];
    const poll = makePoll({ answers: ["Yes", "No"], quiz: false, multipleChoice: false });
    const pollResults = makeResults([{ option: 0, voters: 3 }], 3);
    const fakePollMedia = new Api.MessageMediaPoll({ poll, results: pollResults });
    const fakeMsg = new Api.Message({
      id: 55,
      peerId: new Api.PeerChannel({ channelId: bigInt(100) }),
      date: 0,
      media: fakePollMedia,
      message: "",
    });

    const updatedResults = makeResults([{ option: 0, voters: 3 }], 3);
    const updatesAfterEdit = new Api.Updates({
      updates: [new Api.UpdateMessagePoll({ pollId: poll.id, poll, results: updatedResults })],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });

    const service = makeService(
      invocations,
      () => updatesAfterEdit,
      () => [fakeMsg],
    );

    const result = await service.closePoll("@chat", 55);
    assert.strictEqual(result.totalVoters, 3);

    // Should have called EditMessage
    const editInvocation = invocations.find(
      (r) => (r as { className?: string }).className === "messages.EditMessage",
    ) as { className: string; media?: { poll?: Api.Poll } } | undefined;
    assert.ok(editInvocation, "EditMessage should be called");
    assert.strictEqual(editInvocation.media?.poll?.closed, true);
  });

  it("throws when message is not a poll", async () => {
    const invocations: unknown[] = [];
    const fakeMsg = new Api.Message({
      id: 1,
      peerId: new Api.PeerUser({ userId: bigInt(1) }),
      date: 0,
      message: "not a poll",
    });
    const service = makeService(
      invocations,
      () => new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
      () => [fakeMsg],
    );
    await assert.rejects(service.closePoll("@chat", 1), /not a poll/i);
  });
});

// ─── TelegramService.transcribeAudio ─────────────────────────────────────────

describe("TelegramService.transcribeAudio", () => {
  it("returns transcriptionId as string", async () => {
    const invocations: unknown[] = [];
    const fakeResult = new Api.messages.TranscribedAudio({
      transcriptionId: bigInt("9876543210"),
      text: "Hello world",
      pending: false,
    });
    const service = makeService(invocations, () => fakeResult);
    const result = await service.transcribeAudio("@chat", 1);
    assert.ok(result);
    assert.strictEqual(result.transcriptionId, "9876543210");
    assert.strictEqual(result.text, "Hello world");
    assert.strictEqual(result.pending, false);
  });

  it("returns pending=true when transcription is in progress", async () => {
    const invocations: unknown[] = [];
    const fakeResult = new Api.messages.TranscribedAudio({
      transcriptionId: bigInt("111"),
      text: "",
      pending: true,
      trialRemainsNum: 2,
    });
    const service = makeService(invocations, () => fakeResult);
    const result = await service.transcribeAudio("@chat", 2);
    assert.ok(result);
    assert.strictEqual(result.pending, true);
    assert.strictEqual(result.trialRemainsNum, 2);
  });

  it("includes trialRemainsNum when present", async () => {
    const invocations: unknown[] = [];
    const fakeResult = new Api.messages.TranscribedAudio({
      transcriptionId: bigInt("222"),
      text: "test",
      pending: false,
      trialRemainsNum: 5,
    });
    const service = makeService(invocations, () => fakeResult);
    const result = await service.transcribeAudio("@chat", 3);
    assert.ok(result);
    assert.strictEqual(result.trialRemainsNum, 5);
  });
});

// ─── TelegramService.rateTranscription ───────────────────────────────────────

describe("TelegramService.rateTranscription", () => {
  it("invokes RateTranscribedAudio with correct args", async () => {
    const invocations: unknown[] = [];
    const service = makeService(invocations, () => true);
    await service.rateTranscription("@chat", 5, "9876543210", true);
    const req = invocations[0] as { className: string; transcriptionId: bigInt.BigInteger; good: boolean };
    assert.strictEqual(req.className, "messages.RateTranscribedAudio");
    assert.strictEqual(req.transcriptionId.toString(), "9876543210");
    assert.strictEqual(req.good, true);
  });

  it("passes good=false for poor rating", async () => {
    const invocations: unknown[] = [];
    const service = makeService(invocations, () => true);
    await service.rateTranscription("@chat", 5, "111", false);
    const req = invocations[0] as { good: boolean };
    assert.strictEqual(req.good, false);
  });
});

// ─── TelegramService.getFactCheck ────────────────────────────────────────────

describe("TelegramService.getFactCheck", () => {
  it("returns array with matched messageIds", async () => {
    const invocations: unknown[] = [];
    const fc1 = new Api.FactCheck({
      needCheck: true,
      country: "US",
      text: new Api.TextWithEntities({ text: "This is false", entities: [] }),
      hash: bigInt(42),
    });
    const fc2 = new Api.FactCheck({ needCheck: false, hash: bigInt(0) });
    const service = makeService(invocations, () => [fc1, fc2]);
    const result = await service.getFactCheck("@chat", [10, 20]);
    assert.strictEqual(result.length, 2);
    assert.strictEqual(result[0].messageId, 10);
    assert.strictEqual(result[0].needCheck, true);
    assert.strictEqual(result[0].country, "US");
    assert.strictEqual(result[0].text, "This is false");
    assert.strictEqual(result[0].hash, "42");
    assert.strictEqual(result[1].messageId, 20);
    assert.strictEqual(result[1].needCheck, false);
  });

  it("returns text=undefined when no text in FactCheck", async () => {
    const invocations: unknown[] = [];
    const fc = new Api.FactCheck({ needCheck: false, hash: bigInt(0) });
    const service = makeService(invocations, () => [fc]);
    const result = await service.getFactCheck("@chat", [5]);
    assert.strictEqual(result[0].text, undefined);
  });
});

// ─── TelegramService.sendPaidReaction ────────────────────────────────────────

describe("TelegramService.sendPaidReaction", () => {
  it("does not set private param when opts.private is undefined", async () => {
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () => new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
    );
    await service.sendPaidReaction("@chat", 1, 5);
    const req = invocations[0] as Record<string, unknown>;
    // GramJS class may have the property defined but set to undefined when not passed
    assert.ok(!("private" in req) || req.private === undefined, "private should not be truthy when not specified");
  });

  it("sets private=true when specified", async () => {
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () => new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
    );
    await service.sendPaidReaction("@chat", 1, 3, { private: true });
    const req = invocations[0] as Record<string, unknown>;
    assert.ok(req.private instanceof Api.PaidReactionPrivacyAnonymous);
  });

  it("sets private=false when explicitly public", async () => {
    const invocations: unknown[] = [];
    const service = makeService(
      invocations,
      () => new Api.Updates({ updates: [], users: [], chats: [], date: 0, seq: 0 }),
    );
    await service.sendPaidReaction("@chat", 1, 1, { private: false });
    const req = invocations[0] as Record<string, unknown>;
    assert.ok(req.private instanceof Api.PaidReactionPrivacyDefault);
  });
});

// ─── TelegramService.getPaidReactionPrivacy ───────────────────────────────────

describe("TelegramService.getPaidReactionPrivacy", () => {
  it("returns private=true from UpdatePaidReactionPrivacy", async () => {
    const invocations: unknown[] = [];
    const update = new Api.UpdatePaidReactionPrivacy({ private: new Api.PaidReactionPrivacyAnonymous() });
    const updates = new Api.Updates({
      updates: [update],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });
    const service = makeService(invocations, () => updates);
    const result = await service.getPaidReactionPrivacy();
    assert.strictEqual(result.private, true);
  });

  it("reports the channel reactions are shown as, without its access hash", async () => {
    const update = new Api.UpdatePaidReactionPrivacy({
      private: new Api.PaidReactionPrivacyPeer({
        peer: new Api.InputPeerChannel({ channelId: bigInt(555), accessHash: bigInt(999) }),
      }),
    });
    const updates = new Api.Updates({ updates: [update], users: [], chats: [], date: 0, seq: 0 });
    const service = makeService([], () => updates);
    assert.deepStrictEqual(await service.getPaidReactionPrivacy(), { private: false, sendAs: "-100555" });
    // The published tool text keeps its "show name" wording and adds the peer.
    const { registerReactionTools } = await import("../tools/reactions.js");
    const handlers = new Map<string, () => Promise<{ content: { text: string }[] }>>();
    registerReactionTools(
      {
        registerTool: (name: string, _def: unknown, fn: () => Promise<{ content: { text: string }[] }>) =>
          handlers.set(name, fn),
      } as never,
      Object.assign(service, { isConnected: () => true, ensureConnected: async () => true }) as never,
    );
    const res = await handlers.get("telegram-get-paid-reaction-privacy")?.();
    assert.strictEqual(res?.content[0].text, "Default paid reaction privacy: show name (as peer -100555)");
  });

  it("returns private=false when no UpdatePaidReactionPrivacy in updates", async () => {
    const invocations: unknown[] = [];
    const updates = new Api.Updates({
      updates: [],
      users: [],
      chats: [],
      date: 0,
      seq: 0,
    });
    const service = makeService(invocations, () => updates);
    const result = await service.getPaidReactionPrivacy();
    assert.strictEqual(result.private, false);
  });
});
