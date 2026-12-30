# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.59.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.59.1...v1.59.2) (2026-12-30)


### Fixed

* an answer goes to the chat that was read, not to another one that goes by the same words ([#222](https://github.com/mcp-telegram/mcp-telegram/issues/222)) ([9bda975](https://github.com/mcp-telegram/mcp-telegram/commit/9bda975ea01bf6de5ebfcb783655b19620ce6825))

## [1.59.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.59.0...v1.59.1) (2026-12-28)


### Fixed

* write to a chat only by its full name, never by a part of it ([#220](https://github.com/mcp-telegram/mcp-telegram/issues/220)) ([daaeaea](https://github.com/mcp-telegram/mcp-telegram/commit/daaeaead577d913f6593ec08cea64f9d63f0e598))

## [1.59.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.58.0...v1.59.0) (2026-12-28)


### Added

* uploaded images can go as photos ([#219](https://github.com/mcp-telegram/mcp-telegram/issues/219)) ([2c5aad5](https://github.com/mcp-telegram/mcp-telegram/commit/2c5aad518be2b1b1c40844048f7bf9f52b991666))


### Fixed

* a clear answer when a chat has no message links ([#217](https://github.com/mcp-telegram/mcp-telegram/issues/217)) ([10691cf](https://github.com/mcp-telegram/mcp-telegram/commit/10691cfe9726283bdbbd3828c5b89b474b8a8b0e))

## [1.58.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.57.3...v1.58.0) (2026-12-28)


### Added

* poll options have IDs, hidden results are not shown as zeros ([#215](https://github.com/mcp-telegram/mcp-telegram/issues/215)) ([045bd89](https://github.com/mcp-telegram/mcp-telegram/commit/045bd8967eee43110b2e7ff3ee47880ac7f5015f))

## [1.57.3](https://github.com/mcp-telegram/mcp-telegram/compare/v1.57.2...v1.57.3) (2026-12-27)


### Fixed

* a link with backslashes in its address leads to the right page ([#213](https://github.com/mcp-telegram/mcp-telegram/issues/213)) ([b56cde2](https://github.com/mcp-telegram/mcp-telegram/commit/b56cde2e51c03782ed6106c5456d00378355d755))

## [1.57.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.57.1...v1.57.2) (2026-12-26)


### Fixed

* names and texts of other people cannot pass for entries of a list ([#211](https://github.com/mcp-telegram/mcp-telegram/issues/211)) ([9386958](https://github.com/mcp-telegram/mcp-telegram/commit/9386958848f72415f525270a70994f3fbe930cde))

## [1.57.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.57.0...v1.57.1) (2026-12-26)


### Fixed

* letters outside of ASCII arrive whole in a second window ([#209](https://github.com/mcp-telegram/mcp-telegram/issues/209)) ([b68a603](https://github.com/mcp-telegram/mcp-telegram/commit/b68a603141ea0cb94f278e9dd19e345967b24dff))

## [1.57.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.56.5...v1.57.0) (2026-12-26)


### Added

* telegram-list-chats finds chats with messages in a period ([#207](https://github.com/mcp-telegram/mcp-telegram/issues/207)) ([ec164b4](https://github.com/mcp-telegram/mcp-telegram/commit/ec164b4bf3581ff859c2dd01a100f44c052a68b5))

## [1.56.5](https://github.com/mcp-telegram/mcp-telegram/compare/v1.56.4...v1.56.5) (2026-12-25)


### Fixed

* links and code blocks work with parseMode md ([#204](https://github.com/mcp-telegram/mcp-telegram/issues/204)) ([2467ec1](https://github.com/mcp-telegram/mcp-telegram/commit/2467ec1ed3f7645fd08338805305c8973ef1046c))

## [1.56.4](https://github.com/mcp-telegram/mcp-telegram/compare/v1.56.3...v1.56.4) (2026-12-25)


### Fixed

* a late answer from Telegram does not give a username back to its former owner ([#202](https://github.com/mcp-telegram/mcp-telegram/issues/202)) ([5663c8d](https://github.com/mcp-telegram/mcp-telegram/commit/5663c8de4127f877915dc671f81210f9600d33df))

## [1.56.3](https://github.com/mcp-telegram/mcp-telegram/compare/v1.56.2...v1.56.3) (2026-12-25)


### Fixed

* an answer about a username that Telegram contradicts is not used ([#200](https://github.com/mcp-telegram/mcp-telegram/issues/200)) ([d917b91](https://github.com/mcp-telegram/mcp-telegram/commit/d917b9135c79fbe0d7398d97311aa95e1d4ee657))

## [1.56.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.56.1...v1.56.2) (2026-12-24)


### Fixed

* a message by [@username](https://github.com/username) does not go to its former owner ([#198](https://github.com/mcp-telegram/mcp-telegram/issues/198)) ([ee49dfb](https://github.com/mcp-telegram/mcp-telegram/commit/ee49dfbbce2e0d0fcb326ffb56321b747bfee8bc))

## [1.56.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.56.0...v1.56.1) (2026-12-24)


### Fixed

* a call cancelled in a second window is not carried out ([#196](https://github.com/mcp-telegram/mcp-telegram/issues/196)) ([144a73c](https://github.com/mcp-telegram/mcp-telegram/commit/144a73c46a84521f20ca5463bb082f6e0ad662a7))

## [1.56.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.55.1...v1.56.0) (2026-12-24)


### Added

* a media preview on which the picture can be made out ([#194](https://github.com/mcp-telegram/mcp-telegram/issues/194)) ([db7bfdb](https://github.com/mcp-telegram/mcp-telegram/commit/db7bfdb62dc9a6b483274b8a841621d2d72c5417))

## [1.55.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.55.0...v1.55.1) (2026-12-24)


### Fixed

* delete remembered usernames after 24 hours ([#192](https://github.com/mcp-telegram/mcp-telegram/issues/192)) ([9daa52d](https://github.com/mcp-telegram/mcp-telegram/commit/9daa52d6a6337f27c21201a27a3047027a067bd4))

## [1.55.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.54.2...v1.55.0) (2026-12-24)


### Added

* remember usernames between connections ([#190](https://github.com/mcp-telegram/mcp-telegram/issues/190)) ([bd83462](https://github.com/mcp-telegram/mcp-telegram/commit/bd834629c820e2e0780eb832b20b1caac815a884))

## [1.54.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.54.1...v1.54.2) (2026-12-24)


### Fixed

* **polls:** quizzes can be created again ([#189](https://github.com/mcp-telegram/mcp-telegram/issues/189)) ([c8d0d6d](https://github.com/mcp-telegram/mcp-telegram/commit/c8d0d6da79dfa5759211a92278eb285a67deb155))
* **tools:** tool descriptions match what the tools do ([#187](https://github.com/mcp-telegram/mcp-telegram/issues/187)) ([af01a9a](https://github.com/mcp-telegram/mcp-telegram/commit/af01a9a08d72925fdffb60558183ffe9f18e61a4))

## [1.54.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.54.0...v1.54.1) (2026-12-23)


### Fixed

* share one connection attempt between parallel calls ([#185](https://github.com/mcp-telegram/mcp-telegram/issues/185)) ([4c04db6](https://github.com/mcp-telegram/mcp-telegram/commit/4c04db66d9ad8d1e9f5354dbeb5d2069d75f1858))

## [1.54.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.53.0...v1.54.0) (2026-12-23)


### Added

* **messages:** say what service messages and attachments hold ([#182](https://github.com/mcp-telegram/mcp-telegram/issues/182)) ([166a5d5](https://github.com/mcp-telegram/mcp-telegram/commit/166a5d544d7271c218587263afec461dd7e9ef03))

## [1.53.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.52.1...v1.53.0) (2026-12-23)


### Added

* **messages:** return more than 100 replies, topic messages and global search results per call ([#179](https://github.com/mcp-telegram/mcp-telegram/issues/179)) ([2119ea0](https://github.com/mcp-telegram/mcp-telegram/commit/2119ea0c50bf6322d768ecc188af9f5d92f914b0))

## [1.52.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.52.0...v1.52.1) (2026-12-22)


### Fixed

* **messages:** show polls and other attachments without a file instead of an empty message ([#176](https://github.com/mcp-telegram/mcp-telegram/issues/176)) ([b335ea7](https://github.com/mcp-telegram/mcp-telegram/commit/b335ea7d602dc99487515c4c3583fe58e45ebf24))

## [1.52.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.51.4...v1.52.0) (2026-12-22)


### Added

* stream Telegram chat history to local exports ([#157](https://github.com/mcp-telegram/mcp-telegram/issues/157)) ([2fc0b53](https://github.com/mcp-telegram/mcp-telegram/commit/2fc0b5300ca89d36c80bd216af24b51c35dca70d))

## [1.51.4](https://github.com/mcp-telegram/mcp-telegram/compare/v1.51.3...v1.51.4) (2026-12-22)


### Fixed

* **chats:** resolve usernames and IDs exactly; delete only messages of the given chat ([#173](https://github.com/mcp-telegram/mcp-telegram/issues/173)) ([2da9aab](https://github.com/mcp-telegram/mcp-telegram/commit/2da9aab64258cf0d8a4e0be7effc8305e1af3320))

## [1.51.3](https://github.com/mcp-telegram/mcp-telegram/compare/v1.51.2...v1.51.3) (2026-12-22)


### Fixed

* **tools:** chat info no longer waits up to a minute for the description ([#171](https://github.com/mcp-telegram/mcp-telegram/issues/171)) ([68eefd2](https://github.com/mcp-telegram/mcp-telegram/commit/68eefd2105b815bf5dcc33954ee217836e7771bd))

## [1.51.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.51.1...v1.51.2) (2026-12-22)


### Fixed

* **tools:** answer when a message has no link; chat search no longer waits for descriptions ([#169](https://github.com/mcp-telegram/mcp-telegram/issues/169)) ([fd334ba](https://github.com/mcp-telegram/mcp-telegram/commit/fd334ba9bc2369ad7d2fb963a77fe1723405ac3f))

## [1.51.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.51.0...v1.51.1) (2026-12-22)


### Fixed

* **tools:** report messages without replies, discussion or voice as results ([#167](https://github.com/mcp-telegram/mcp-telegram/issues/167)) ([0f977af](https://github.com/mcp-telegram/mcp-telegram/commit/0f977afe7b074a6119595e9934e30a328c9ffd0a))

## [1.51.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.50.1...v1.51.0) (2026-12-21)


### Added

* **ids:** print channels and groups as marked IDs, find numeric IDs beyond the first 100 dialogs ([#165](https://github.com/mcp-telegram/mcp-telegram/issues/165)) ([0779826](https://github.com/mcp-telegram/mcp-telegram/commit/077982636161b42f4d60c9025df89a6621f63c61))

## [1.50.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.50.0...v1.50.1) (2026-12-21)


### Fixed

* **tools:** report join requests, non-membership and chats without topics as results; never re-press a button on BOT_RESPONSE_TIMEOUT ([#163](https://github.com/mcp-telegram/mcp-telegram/issues/163)) ([f677e28](https://github.com/mcp-telegram/mcp-telegram/commit/f677e287542cb6ef9cb8f6eb3faafe6273856b31))

## [1.50.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.49.1...v1.50.0) (2026-12-21)


### Added

* **client:** move from GramJS to teleproto (TL layer 237) ([#155](https://github.com/mcp-telegram/mcp-telegram/issues/155)) ([89775e4](https://github.com/mcp-telegram/mcp-telegram/commit/89775e4506cfde59ae7b28c863ce7aa59ec5f241))


### Notes

* The MTProto client is now [teleproto](https://github.com/sanyok12345/teleproto) 1.237.0 (TL layer 237) instead of GramJS, which is archived. Existing session files keep working.
* `TELEGRAM_USE_WSS=true` now connects over WebSocket (`wss://`, port 443). Plain TCP already uses port 443 by default.
* Helpers exported from `./service` that take TL objects now expect teleproto objects; `summarizeSavedMusic` also accepts the previous `{ count, documents }` shape.
* RPC error messages keep the GramJS format (`400: CODE (caused by …)`), with teleproto's description appended.

### Documentation

* require Node.js 22 or later, as CI tests ([#161](https://github.com/mcp-telegram/mcp-telegram/issues/161)) ([0bf47f4](https://github.com/mcp-telegram/mcp-telegram/commit/0bf47f4e641fa2a425483e63449ef10226a336d7))

## [1.49.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.49.0...v1.49.1) (2026-12-21)


### Fixed

* **deps:** refresh MCP SDK, TypeScript and dev tooling ([#158](https://github.com/mcp-telegram/mcp-telegram/issues/158)) ([4cc31e8](https://github.com/mcp-telegram/mcp-telegram/commit/4cc31e86b5af03fc1349d11ab086b9a6c977f02a))

## [1.49.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.48.3...v1.49.0) (2026-12-10)


### Added

* **client:** name the Telegram device after the package, configurable via clientInfo and TELEGRAM_DEVICE_MODEL ([#151](https://github.com/mcp-telegram/mcp-telegram/issues/151)) ([92d11f9](https://github.com/mcp-telegram/mcp-telegram/commit/92d11f96bbf58ac1e3c8150ba1ece5e96b0fb55f))


### Fixed

* **create-group:** report invite failures next to the created group instead of failing ([#102](https://github.com/mcp-telegram/mcp-telegram/issues/102)) ([#150](https://github.com/mcp-telegram/mcp-telegram/issues/150)) ([11a408b](https://github.com/mcp-telegram/mcp-telegram/commit/11a408b6707c0d398538b65359a1d9ac8aa0bdd0))

## [1.48.3](https://github.com/mcp-telegram/mcp-telegram/compare/v1.48.2...v1.48.3) (2026-12-06)


### Fixed

* standalone server binary crashed on start reading package.json ([#147](https://github.com/mcp-telegram/mcp-telegram/issues/147)) ([0588cf2](https://github.com/mcp-telegram/mcp-telegram/commit/0588cf294dc07cc22096343f19b9ec19758333b4))

## [1.48.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.48.1...v1.48.2) (2026-12-06)


### Fixed

* **deps:** bump cross-spawn to 7.1.2 ([#145](https://github.com/mcp-telegram/mcp-telegram/issues/145)) ([7de195f](https://github.com/mcp-telegram/mcp-telegram/commit/7de195f4bb648b39e58f402ec9e39e46d27d90e1))

## [1.48.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.48.0...v1.48.1) (2026-11-30)


### Fixed

* **tools:** get-peer-stories description no longer promises story media download ([e49b6f7](https://github.com/mcp-telegram/mcp-telegram/commit/e49b6f70ae5a9d7ad078b7dd340abcba0a2c991e))

## [1.48.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.47.1...v1.48.0) (2026-11-26)


### Added

* **contacts:** getContactStatus - fresh one-user contact check without downloading the contact list ([16a51a7](https://github.com/mcp-telegram/mcp-telegram/commit/16a51a7572c535e6941898f2fe71973b9e99d6b8))

## [1.47.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.47.0...v1.47.1) (2026-11-18)


### Fixed

* **media:** skip the defensive chunk copy in uploadStream for sources that own their buffers ([#140](https://github.com/mcp-telegram/mcp-telegram/issues/140)) ([5721087](https://github.com/mcp-telegram/mcp-telegram/commit/57210870888dababb7ef971e0544c35a51ea9055))

## [1.47.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.46.1...v1.47.0) (2026-11-17)


### Added

* **media:** stream downloads and uploads over MTProto without buffering whole files, keep video notes round, report the real reason a download fails ([#138](https://github.com/mcp-telegram/mcp-telegram/issues/138)) ([d5442e8](https://github.com/mcp-telegram/mcp-telegram/commit/d5442e8932d1b5d35e62b92ce474684ca2e21102))

## [1.46.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.46.0...v1.46.1) (2026-11-17)


### Fixed

* **deps:** update hono 4.13.19 and @hono/node-server 2.1.9 (security advisories), dotenv, biome, @types/node ([#135](https://github.com/mcp-telegram/mcp-telegram/issues/135)) ([54c5875](https://github.com/mcp-telegram/mcp-telegram/commit/54c5875cd603a0f4bf2fb591b6c087ba19acb591))

## [1.46.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.45.1...v1.46.0) (2026-11-17)


### Added

* **tools:** show folder contents, add or remove chats in a folder, rename and delete contacts ([#133](https://github.com/mcp-telegram/mcp-telegram/issues/133)) ([eac43bc](https://github.com/mcp-telegram/mcp-telegram/commit/eac43bc9ab34494b165d962a67f7c0eebb4bd266))

## [1.45.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.45.0...v1.45.1) (2026-11-02)


### Fixed

* **security:** tighten the session folder on start, run the daemon unit with systemd hardening, ship binaries with checksums and provenance ([#129](https://github.com/mcp-telegram/mcp-telegram/issues/129)) ([fa3c61b](https://github.com/mcp-telegram/mcp-telegram/commit/fa3c61b21d320ee2f04f294711d1944b920dd267))

## [1.45.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.44.2...v1.45.0) (2026-11-02)


### Added

* **security:** restrict file tools to safe folders and keep chat text from forging output lines ([#126](https://github.com/mcp-telegram/mcp-telegram/issues/126)) ([cec1489](https://github.com/mcp-telegram/mcp-telegram/commit/cec1489096ca8e11e330a3f0e1138409094e27c4))

## [1.44.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.44.1...v1.44.2) (2026-11-01)


### Fixed

* **messages:** mark every unread forum topic read and list forums with unread topics ([#124](https://github.com/mcp-telegram/mcp-telegram/issues/124)) ([b473b84](https://github.com/mcp-telegram/mcp-telegram/commit/b473b84bd59c3c2922d0bdc1734ee71f1acd5e63))
* **messages:** return Instant View text as labelled webpage media ([#77](https://github.com/mcp-telegram/mcp-telegram/issues/77)) ([7edebde](https://github.com/mcp-telegram/mcp-telegram/commit/7edebde3599d255ac8e878922fd71dc1c7679668))

## [1.44.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.44.0...v1.44.1) (2026-10-26)


### Fixed

* **admin-log:** name admin log actions with a linear regex and give CI a read-only token ([#119](https://github.com/mcp-telegram/mcp-telegram/issues/119)) ([2b9dbea](https://github.com/mcp-telegram/mcp-telegram/commit/2b9dbeacbb3d745ee6d3e33dee79eca81cc33f7a))

## [1.44.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.7...v1.44.0) (2026-10-26)


### Added

* **stickers:** expose custom emoji ids and list installed emoji sets ([#107](https://github.com/mcp-telegram/mcp-telegram/issues/107)) ([ef18dc5](https://github.com/mcp-telegram/mcp-telegram/commit/ef18dc57fbb9904706ffc61e25cce0142c7b1dfc))


### Fixed

* **groups:** return the underlying cause when create-group has no chat ([#100](https://github.com/mcp-telegram/mcp-telegram/issues/100)) ([7eb9a24](https://github.com/mcp-telegram/mcp-telegram/commit/7eb9a241861fc8cf995ff9fc5246c64288aba40d)), closes [#95](https://github.com/mcp-telegram/mcp-telegram/issues/95)

## [1.43.7](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.6...v1.43.7) (2026-10-26)


### Fixed

* **deps:** update MCP SDK, dotenv, vitepress and Bun 1.4.4; patch vulnerable transitive body-parser, fast-uri and ip-address ([#113](https://github.com/mcp-telegram/mcp-telegram/issues/113)) ([23307f5](https://github.com/mcp-telegram/mcp-telegram/commit/23307f5f01cfb4d7a0b6458b4229f8f142cb3746))

## [1.43.6](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.5...v1.43.6) (2026-10-13)


### Fixed

* **deps:** update MCP SDK, zod, dotenv, setup-node and Bun 1.4.3; patch vulnerable transitive proxy-addr and source-map-js ([d19c35f](https://github.com/mcp-telegram/mcp-telegram/commit/d19c35f316e0a2f0a89b2ec3d4b8ed7d051d4e83))

## [1.43.5](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.4...v1.43.5) (2026-10-13)


### Fixed

* **chats:** resolve bare numeric chat IDs via dialogs in resolveChat ([5de5756](https://github.com/mcp-telegram/mcp-telegram/commit/5de57565889e9b09dc4b5a7b9c2c6c61b0fbf8de))

## [1.43.4](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.3...v1.43.4) (2026-10-05)


### Fixed

* **deps:** upgrade dotenv to 18 with synchronized lockfiles ([43acc3f](https://github.com/mcp-telegram/mcp-telegram/commit/43acc3fcddfe7aa392eeea91781c4d941d71d307))

## [1.43.3](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.2...v1.43.3) (2026-10-05)


### Fixed

* **deps:** update MCP SDK and resolve vulnerable transitive dependencies ([2c239c6](https://github.com/mcp-telegram/mcp-telegram/commit/2c239c6e8f2656b75edda3ce02bb0f422574f79a))

## [1.43.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.1...v1.43.2) (2026-10-03)


### Fixed

* **media:** bound private media downloads before buffering ([436aa3f](https://github.com/mcp-telegram/mcp-telegram/commit/436aa3f49366d81a63d8f3bee18bb458ca7c7a15))
* **messages:** sending into a forum topic without replyTo lands in that topic, not in General ([9a23fba](https://github.com/mcp-telegram/mcp-telegram/commit/9a23fba572e02233f08a2393f329f0a648750936))
* **tools:** describe set-admin rights accurately and state tool relationships as facts, not orders ([#101](https://github.com/mcp-telegram/mcp-telegram/issues/101)) ([fbac57e](https://github.com/mcp-telegram/mcp-telegram/commit/fbac57e103440d494cd7757053eb4bac4a1cf8d0))
* **tools:** descriptions state which tool provides an ID as a fact instead of telling the model to call it ([b3d4aca](https://github.com/mcp-telegram/mcp-telegram/commit/b3d4aca44d1d2036a53430e40dfcccd28d184cd9))


### Documentation

* link the public roadmap board ([cd4cd92](https://github.com/mcp-telegram/mcp-telegram/commit/cd4cd926a1e535e0f969a7e6a2305c48ec517979))
* **tools:** send-voice says only OGG/Opus arrives as a voice message ([2edac09](https://github.com/mcp-telegram/mcp-telegram/commit/2edac098ecdfd1e74cb4ef22346134e06d0a2108))

## [1.43.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.43.0...v1.43.1) (2026-09-29)


### Fixed

* **client:** destroy GramJS clients instead of orphaning them on failed connect, disconnect and clearSession ([994229d](https://github.com/mcp-telegram/mcp-telegram/commit/994229d370ecbc8cb8f1dbe31b893f9f635dae57))

## [1.43.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.42.0...v1.43.0) (2026-09-21)


### Added

* **media:** let callers name uploaded files so Telegram gets the real name and MIME ([eb1bd66](https://github.com/mcp-telegram/mcp-telegram/commit/eb1bd66a1b8994506d48909c5626fb8162736134))

## [1.42.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.7...v1.42.0) (2026-09-16)


### Added

* **profiles:** Add telegram-get-saved-music ([#79](https://github.com/mcp-telegram/mcp-telegram/issues/79)) ([f9440dd](https://github.com/mcp-telegram/mcp-telegram/commit/f9440ddfe68f1da2e48351cb22682e3e8ddeb172))


### Fixed

* **docs:** restore ru/zh outline and last-updated labels dropped by the VitePress 2 rename ([65907ad](https://github.com/mcp-telegram/mcp-telegram/commit/65907adc88d7c6ac9c136f541e2985d3c2006025))


### Documentation

* cover telegram-get-saved-music in en/ru/zh and bump the tool count to 182 ([e58ac9d](https://github.com/mcp-telegram/mcp-telegram/commit/e58ac9d051f25134764c9e362537bada15264b69))

## [1.41.7](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.6...v1.41.7) (2026-09-10)


### Documentation

* **registry:** brand the MCP Registry listing as Chatroost, mark it unofficial and advertise the hosted remote endpoint ([e27634a](https://github.com/mcp-telegram/mcp-telegram/commit/e27634ad343aba6e2f371b7e0198423e8f60e0ad))

## [1.41.6](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.5...v1.41.6) (2026-08-27)


### Fixed

* **groups:** unwrap messages.InvitedUsers so basic-group creation stops failing after the group is created ([1ec97ff](https://github.com/mcp-telegram/mcp-telegram/commit/1ec97ff1aefd41a13c16c608427c6e1add087821))
* **messages:** defer the length check to Telegram when parseMode is set, since markup is not the sent text ([cc7f80e](https://github.com/mcp-telegram/mcp-telegram/commit/cc7f80e7d6297435544e541010d6a1782244dffc))
* **messages:** reject over-long message text locally instead of round-tripping into MESSAGE_TOO_LONG ([70e16f2](https://github.com/mcp-telegram/mcp-telegram/commit/70e16f23bc87cf37ac560adc3962807f6bbe4d1e))


### Documentation

* name the GitHub Pages site Self-Hosted Docs so it stops competing with the cloud site ([252eb76](https://github.com/mcp-telegram/mcp-telegram/commit/252eb765831475af2da0441b2e4e6911be05c275))

## [1.41.5](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.4...v1.41.5) (2026-08-20)


### Fixed

* **daemon:** rebuild the client when MTProto drops instead of wedging on a sticky connected flag ([#71](https://github.com/mcp-telegram/mcp-telegram/issues/71)) ([d646fd8](https://github.com/mcp-telegram/mcp-telegram/commit/d646fd83c982998353650fee1f5232899ce10bb6))
* **ipc:** map the daemon socket to a named pipe on win32 so the server starts on Windows ([#69](https://github.com/mcp-telegram/mcp-telegram/issues/69)) ([95e4ede](https://github.com/mcp-telegram/mcp-telegram/commit/95e4ede4f6bea3be0e0cbba543e467e294a308df))
* **test:** quote the test glob so npm test actually runs the suite on Windows ([77ec84d](https://github.com/mcp-telegram/mcp-telegram/commit/77ec84d620dd401f4a79f0052a37384855031ebc))

## [1.41.4](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.3...v1.41.4) (2026-08-20)


### Fixed

* **rate-limiter:** detect GramJS FloodWaitError so flood retries actually run ([b1686b0](https://github.com/mcp-telegram/mcp-telegram/commit/b1686b05357d4e2185bceb3be7c0587681d4361f))
* **tools:** telegram-get-my-role must pass InputPeerSelf, not InputUserSelf ([61da6de](https://github.com/mcp-telegram/mcp-telegram/commit/61da6de70eecfe5e8aa0d45e8bb0a21e812c2d8c))


### Documentation

* **seo:** align site title, meta description and tool count (59 -&gt; 181) with README ([c2cc076](https://github.com/mcp-telegram/mcp-telegram/commit/c2cc0761ff24418a5734cafb573b4afa40995ac6))

## [1.41.3](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.2...v1.41.3) (2026-08-06)


### Documentation

* **seo:** lead README with "Telegram MCP Server" keyword ([e8a3902](https://github.com/mcp-telegram/mcp-telegram/commit/e8a3902f02f7be7e948c3b0c4a0bd0a1fec67254))

## [1.41.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.1...v1.41.2) (2026-07-12)


### Fixed

* **client:** cap gramJS logger at ERROR to prevent reconnect-storm log flooding ([0c3ed8f](https://github.com/mcp-telegram/mcp-telegram/commit/0c3ed8fad3e2b82a9f2a16fc7ec195ddb004992c))

## [1.41.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.41.0...v1.41.1) (2026-07-08)


### Performance

* **tools:** curate stars/press-button/report-story output to cut response tokens ([06d3fa1](https://github.com/mcp-telegram/mcp-telegram/commit/06d3fa113eb287237aff6c4d866785b06e9cd660))


### Documentation

* document chat folders, global privacy and Stars opt-in tools (181/181 tools covered in en/ru/zh) ([3859214](https://github.com/mcp-telegram/mcp-telegram/commit/38592144ea8f55d3263141a80279df57708a2a57))

## [1.41.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.40.0...v1.41.0) (2026-06-26)


### Added

* **registry:** publish to the official MCP Registry via GitHub OIDC ([a4f1a71](https://github.com/mcp-telegram/mcp-telegram/commit/a4f1a71f5ca17f7b8deb8eb6bce120c869191e93))


### Fixed

* **registry:** checkout default ref, not the tag, for metadata publish ([c49a913](https://github.com/mcp-telegram/mcp-telegram/commit/c49a913d55644eb3eee6797acc3cde0cc1375e70))

## [1.40.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.39.1...v1.40.0) (2026-06-23)


### Added

* **media:** add thumbnail option to downloadMediaAsBuffer ([#64](https://github.com/mcp-telegram/mcp-telegram/issues/64)) ([d9f302c](https://github.com/mcp-telegram/mcp-telegram/commit/d9f302c8efde73a8d86467b23d05b8a12650662f))

## [1.39.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.39.0...v1.39.1) (2026-06-21)


### Fixed

* **resolve:** recover bare numeric peer IDs that lack access_hash ([#62](https://github.com/mcp-telegram/mcp-telegram/issues/62)) ([678077a](https://github.com/mcp-telegram/mcp-telegram/commit/678077a78ce3a5852e07d5d831f664c3e08a81e3))

## [1.39.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.38.2...v1.39.0) (2026-06-21)


### Added

* complete QR login for accounts with 2FA ([#59](https://github.com/mcp-telegram/mcp-telegram/issues/59)) ([8b57965](https://github.com/mcp-telegram/mcp-telegram/commit/8b5796584edcc974d31b410db15fe1ee31ca84ca))

## [1.38.2](https://github.com/mcp-telegram/mcp-telegram/compare/v1.38.1...v1.38.2) (2026-06-19)


### Documentation

* backfill v1.27–v1.28 in CHANGELOG; bump Pages actions off Node 20 ([#56](https://github.com/mcp-telegram/mcp-telegram/issues/56)) ([7786819](https://github.com/mcp-telegram/mcp-telegram/commit/778681917a2bc133ea8821e2ff8739a3f859b257))
* generate changelog pages from CHANGELOG.md + refresh README ([#54](https://github.com/mcp-telegram/mcp-telegram/issues/54)) ([4422901](https://github.com/mcp-telegram/mcp-telegram/commit/442290178c5bee43cc6828f794ce468930cbe945))

## [1.38.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.38.0...v1.38.1) (2026-06-10)


### Fixed

* **deps:** bump transitive hono 4.12.18 → 4.12.25 (security) ([f90b32c](https://github.com/mcp-telegram/mcp-telegram/commit/f90b32c61588c92e4f83d938d6b68c83d4deb82f))


### Documentation

* **daemon:** fix dead link to packaging/ — point at GitHub, not a relative path ([0574c6a](https://github.com/mcp-telegram/mcp-telegram/commit/0574c6a369b9c0d30311abf374c59f80462b289e))

## [1.38.0](https://github.com/mcp-telegram/mcp-telegram/compare/v1.37.1...v1.38.0) (2026-06-10)


### Added

* shared daemon (serve mode) for concurrent MCP clients ([#49](https://github.com/mcp-telegram/mcp-telegram/issues/49)) ([7568927](https://github.com/mcp-telegram/mcp-telegram/commit/75689270ffb21ca4f14e9e7673a36af25f36cde5))

## [1.37.1](https://github.com/mcp-telegram/mcp-telegram/compare/v1.37.0...v1.37.1) (2026-06-06)


### Fixed

* **build:** clean dist/ before tsc so stale artifacts don't ship to npm ([f56676d](https://github.com/mcp-telegram/mcp-telegram/commit/f56676d9b610865145fe595ac806538f7e959741))

## [1.37.0] — 2026-06-04

### Added

- `TELEGRAM_USE_WSS` env-var. When set to `true`, gramJS uses port `443` instead of the default `80` for the MTProto TCPFull transport. This unblocks deployments on VPS/hosting IP ranges where outbound port `80` to Telegram DC IP blocks is dropped (anti-abuse policy on some shared-VPS providers), which otherwise hangs the client forever in `Connecting to ...:80/TCPFull...`. Default is `false`, so existing setups are unaffected. Contributed by Ivan Ponomarev (@Baho73).
- When `TELEGRAM_USE_WSS=true` is combined with `TELEGRAM_PROXY_*` (which gramJS cannot do — SSL transport over a proxy is unsupported), the conflict is now detected early: a clear warning is logged and `useWSS` is ignored, letting the proxy take precedence, instead of crashing deep inside `connect()`.

## [1.36.5] — 2026-06-01

### Changed

- Dependency update (devDep only, no behavioral or API changes): `tsx` `^4.22.3` → `^4.22.4`. Used to run the server outside Docker (`dev`/`login` scripts); not part of the published runtime. All three lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `bun.lock`) synced.

## [1.36.4] — 2026-05-28

### Changed

- Dependency update (devDep only): `@biomejs/biome` `^2.4.15` → `^2.4.16` (lint/format only).

## [1.36.3] — 2026-05-10

### Fixed

- CI-only fix. The `publish-binaries` job in `.github/workflows/publish.yml` failed for v1.36.2 because `bun install --frozen-lockfile` rejected the `@biomejs/biome` 2.4.14 → 2.4.15 drift in `package.json` (since the bump went through `npm install` which doesn't touch `bun.lock`). Dropped `--frozen-lockfile` from the compile-only job (npm consumers are unaffected — that job already validated the dependency tree via `npm ci` against `package-lock.json`). Bun runner version bumped 1.3.11 → 1.3.13 to pick up registry resolver fixes.

No code changes since v1.36.2. This release exists only to re-trigger `publish-binaries` against the corrected workflow.

## [1.36.2] — 2026-05-10

### Changed

- Dependency updates (no behavioral changes, no API surface changes):
  - `@biomejs/biome` `^2.4.14` → `^2.4.15` (devDep, lint/format only)
  - `biome.json` schema bumped to 2.4.15 via `biome migrate --write`
- `npm audit fix` resolved 9 transitive advisories pulled in via `@modelcontextprotocol/sdk`:
  - `hono` 4.12.9 → 4.12.18 (CSS injection in JSX SSR, JWT NumericDate, Cache `Vary`, etc.)
  - `fast-uri` 3.1.0 → 3.1.2 (host confusion + path traversal)
  - `ip-address` 10.1.0 → 10.2.0 (Address6 HTML XSS)
  - `@hono/node-server` 1.19.11 → 1.19.14 (middleware bypass via repeated slashes)
  - `express-rate-limit` 8.3.1 → 8.5.1
- 3 remaining moderate advisories in `vitepress → vite → esbuild` are dev-only (docs site) with no upstream fix available.

## [1.36.1] — 2026-05-04

### Fixed

- Add `big-integer` as a direct dependency. Previously it was imported by `src/telegram-client.ts` and `src/telegram-helpers.ts` but only resolved transitively, which broke `tsc --noEmit` on strict-hoisting installers like pnpm.

### Changed

- Dependency updates (no behavioral changes):
  - `zod` `^4.3.6` → `^4.4.3` (patch bump, runtime backward-compatible)
  - `@biomejs/biome` `^2.4.13` → `^2.4.14` (devDep, lint/format only)

## [1.36.0] — 2026-04-28

### Added

**Tool manifest export — introspect the catalog without standing up an MCP transport.**

A new `@overpod/mcp-telegram/manifest` subpath export and `mcp-telegram-manifest` bin entry let consumers (and downstream cloud distributions) ask the package "what tools do you register, and at what risk tier?" without booting a real Telegram session.

```ts
import { getToolManifest } from "@overpod/mcp-telegram/manifest";

const m = getToolManifest();
// {
//   generatedAt: "2026-04-28T...Z",
//   toolCount: 181,
//   tiers: { "read-only": 74, write: 96, destructive: 11 },
//   tools: [{ name: "telegram-status", tier: "read-only", description: "...", hasInput: false }, ...]
// }
```

CLI variant:

```bash
mcp-telegram-manifest                # writes manifest.json
mcp-telegram-manifest path/out.json  # writes to path/out.json
mcp-telegram-manifest -               # writes JSON to stdout
```

How it works: instantiates an `McpServer`, calls the existing `registerTools()` with a stub service (only types matter — every `telegram.*` call lives inside async tool callbacks, not the registration phase), then introspects the SDK's registered tools and classifies each by `annotations`:

- `destructiveHint: true` → `destructive`
- `readOnlyHint: true` → `read-only`
- otherwise → `write`

Opt-in env flags (`MCP_TELEGRAM_ENABLE_STARS`, `MCP_TELEGRAM_ENABLE_GROUP_CALLS`, `MCP_TELEGRAM_ENABLE_QUICK_REPLIES`) are forced ON during introspection so consumers always see the full catalog, then restored to the caller's prior values. The result is cached for the process lifetime.

This is the foundation for upstream parity gates (e.g. cloud distributions that ship a curated whitelist can detect drift in CI by comparing their whitelist against `getToolManifest().tools`).

### Notes

- New public API surface; no breaking changes to existing exports.
- `src/manifest.ts` and 13 new tests added; total test count: 505.
- Build now sets executable bits on all `dist/*-cli.js` outputs (was npm-install-time only for `bin` entries).

## [1.35.0] — 2026-04-25

### Changed

**Rate limiter — structured stderr events for retries.**

The internal `RateLimiter` previously logged `FLOOD_WAIT` and network retries as
human-readable strings via `console.error`, and the temporary-server-error
branch (5xx, etc.) was silent. All three retry branches now emit a single
structured stderr line per event:

```
[rate-limiter] event {"event":"flood_wait","context":"list-chats","seconds":30,"attempt":1,"maxRetries":3}
```

Event types: `flood_wait`, `network_retry`, `temporary_retry`. Each event
carries:

- `event` — event class (string literal)
- `context` — caller-supplied operation name (never user input / PII)
- `attempt` / `maxRetries` — retry counters
- `seconds` (flood_wait only) or `delayMs` (network/temporary)
- `error` (network/temporary only) — the upstream Telegram error message

This is a logging contract change, not a behaviour change: retry timing,
backoff, and error-throwing semantics are identical to 1.34.0.

### Why this matters

Downstream log collectors can now aggregate retry rates by event class and
caller without parsing free-form English. `mcp-telegram-cloud` v1.12.0+ wires
this into SigNoz directly. Self-hosters can `grep '\[rate-limiter\] event'` or
pipe into any structured log pipeline.

### Compatibility

No breaking changes. No new dependencies. No new environment variables.
Tests: 490/490 pass.

## [1.34.0] — 2026-04-24

### Added

**Star Gifts (7 new tools, opt-in `MCP_TELEGRAM_ENABLE_STARS=1`):**
- **telegram-get-available-star-gifts** — List all available Star Gift catalog items: gift ID, cost in Stars, conversion value, limited-edition availability, and upgrade cost
- **telegram-get-saved-star-gifts** — List Star Gifts received by a user/chat. Supports pagination (`offset`/`nextOffset`), filter flags (`excludeUnsaved`, `excludeSaved`, `excludeUnlimited`, `excludeLimited`, `excludeUnique`), and `sortByValue`. Returns kind (regular/unique), from-peer, date, and upgrade eligibility
- **telegram-save-star-gift** — Show or hide a received gift on your profile. For personal gifts pass `msgId`; for chat/channel gifts pass `chatId` + `savedId`. Set `unsave=true` to hide, omit to show
- **telegram-convert-star-gift** — Convert a received gift into Stars (non-reversible, removes gift from profile). Same addressing as save: `msgId` for personal, `chatId`+`savedId` for chat gifts
- **telegram-get-stars-topup-options** — List available Stars top-up tiers with star count, currency, price amount (smallest currency units), and extended/standard tier flag
- **telegram-get-stars-subscriptions** — List active Stars subscriptions for a peer (`me` for self). Returns subscription ID, peer, until date, billing period (seconds), price in Stars, canceled status, and title. Pagination via `offset`
- **telegram-change-stars-subscription** — Cancel or restore a Stars subscription by ID. `canceled=true` to cancel before next renewal, `canceled=false` to restore

## [1.33.0] — 2026-04-24

### Added

**Folder management (6 new tools):**
- **telegram-create-folder** — Create a new chat folder. Accepts `title` (max 12 chars), optional `emoticon`, type flags (`contacts`, `nonContacts`, `groups`, `broadcasts`, `bots`), filter flags (`excludeMuted`, `excludeRead`, `excludeArchived`), and peer lists (`includePeers`, `excludePeers`, `pinnedPeers` max 5). Auto-assigns the next available folder ID ≥ 2. Returns the new ID
- **telegram-edit-folder** — Edit an existing folder by `id`. Only pass fields to change — omitted fields preserve current values (fetches current state first via `messages.GetDialogFilters`)
- **telegram-delete-folder** — Delete a chat folder by ID. Chats remain in All Chats. System folders (0 = All Chats, 1 = Archive) cannot be deleted. Uses `messages.UpdateDialogFilter` without a filter argument
- **telegram-reorder-folders** — Set the display order of folders by passing an ordered array of folder IDs. Uses `messages.UpdateDialogFiltersOrder`
- **telegram-get-suggested-folders** — Fetch Telegram's server-side folder suggestions based on your chat list (e.g. "Unread", "Work", "Personal"). Skips `DialogFilterDefault` entries that lack a title
- **telegram-toggle-folder-tags** — Enable or disable folder tag labels on messages in chat lists. Requires Telegram Premium. Uses `messages.ToggleDialogFilterTags`

**Global privacy (2 new tools):**
- **telegram-get-global-privacy-settings** — Read all five global privacy flags: `archiveAndMuteNewNoncontactPeers`, `keepArchivedUnmuted`, `keepArchivedFolders`, `hideReadMarks`, `newNoncontactPeersRequirePremium`. Returns JSON
- **telegram-set-global-privacy-settings** — Update any subset of global privacy flags. Fetches current settings first and merges only the fields you pass. `hideReadMarks` and `newNoncontactPeersRequirePremium` require Telegram Premium

## [1.32.0] — 2026-04-24

### Added

**Profile write (8 new tools):**
- **telegram-set-emoji-status** — Set custom animated emoji status next to your name (Telegram Premium). Pass `documentId` or `collectibleId`; omit both to clear. Supports optional expiry via `untilUnix`
- **telegram-list-emoji-statuses** — List available emoji statuses: `default`, `recent`, `channel_default`, or `collectible` (Premium). Returns `documentId`, `until`, collectible `title`/`slug`
- **telegram-clear-recent-emoji-statuses** — Remove all entries from the "recent" emoji status picker section
- **telegram-set-profile-color** — Set your name or profile background color. `forProfile=false` = chat list name color; `forProfile=true` = profile page background (Premium). Accepts color index 0-6 (free) or 7-20 (Premium) plus optional background pattern emoji
- **telegram-set-birthday** — Add/update birthday on profile (`day` + `month` required, `year` optional to hide age). Pass `clear=true` to remove
- **telegram-set-personal-channel** — Feature a channel on your profile as "Personal Channel". Pass `channelId` or `clear=true` to remove
- **telegram-set-profile-photo** — Upload static (JPEG/PNG) or animated (MP4, square, ≤10s) avatar. Optional `fallback=true` sets it as the privacy fallback shown when your main photo is hidden
- **telegram-delete-profile-photo** — Delete one or more profile photos by photo ID (stringified long). Fetches your photo history internally to build the required `InputPhoto`; reports which IDs were not found

**Business write (9 tools, including migrated read-only tool):**
- **telegram-get-business-chat-links** — Moved from `account.ts` to new `business.ts` module. Behavior unchanged (read-only list of Business chat links)
- **telegram-create-business-chat-link** — Create a `t.me/m/...` deep-link pre-filled with a message. Supports `parseMode` (md/html), optional admin `title`. Returns JSON with `link`, `slug`, `message`, `views`
- **telegram-edit-business-chat-link** — Update an existing Business chat link by slug. Same options as create
- **telegram-delete-business-chat-link** — Delete a Business chat link by slug
- **telegram-resolve-business-chat-link** — Resolve a slug to see who it opens a chat with and the pre-filled message. Returns `peerId`, `peerType`, `message`, `entityCount`
- **telegram-set-business-hours** — Configure weekly work hours (Telegram Business required). Input: `timezone` (IANA string) + `schedule` array of `{day, openFrom, openTo}` in HH:MM. Internally converts to minute-of-week (0–10079). `clear=true` disables
- **telegram-set-business-location** — Set street address ± geo coordinates for Business profile. `clear=true` removes
- **telegram-set-business-greeting** — Auto-reply for new conversations using a Quick Reply shortcut as template. `audience` enum (all_new / contacts_only / non_contacts / existing_only), `noActivityDays`, optional include/excludeUsers. `clear=true` disables
- **telegram-set-business-away** — Auto-reply when offline or outside hours. `schedule` enum (always / outside_hours / custom). `custom` requires `customFrom`/`customTo` Unix timestamps. `offlineOnly` flag. Same audience model as greeting. `clear=true` disables
- **telegram-set-business-intro** — Intro card shown to new users: `title` (≤32) + `description` (≤70) + optional sticker (requires `stickerId` + `stickerAccessHash` + `stickerFileReference` all together). `clear=true` removes

### Notes
- All Premium-gated tools (`telegram-set-emoji-status`, `telegram-set-profile-color` with index ≥ 7 or `backgroundEmojiId`) throw `PREMIUM_ACCOUNT_REQUIRED` from Telegram on non-Premium accounts — the error is propagated as-is
- All Business-gated tools throw `BUSINESS_PEER_INVALID` or similar when the account lacks Telegram Business subscription
- `telegram-get-business-chat-links` moved to `src/tools/business.ts` — tool name and behavior unchanged
- `telegram-set-profile-photo`: uploads via GramJS `uploadFile` (4 workers). Video must be square MP4, ≤10s; server enforces its own size limits
- `telegram-delete-profile-photo`: calls `photos.GetUserPhotos` first (up to 100) to resolve `accessHash` + `fileReference` from the photo ID; IDs not in your history are returned in `missing` array

## [1.31.0] — 2026-04-24

### Added
- **telegram-vote-poll** — Vote in a poll by option index (single/multi-choice). Empty array retracts vote.
- **telegram-get-poll-results** — Get aggregated poll results: vote counts, percentages, quiz answer status
- **telegram-get-poll-voters** — List users who voted for specific poll options (public polls only, paginated)
- **telegram-close-poll** — Permanently close a poll (irreversible; prevents further voting)
- **telegram-transcribe-audio** — Start server-side transcription of a voice/video note (Telegram Premium)
- **telegram-get-transcription** — Poll for updated transcription status (idempotent re-call)
- **telegram-rate-transcription** — Rate transcription quality (good/poor) to improve speech-to-text
- **telegram-get-fact-check** — Get fact-check annotations on channel messages (batch up to 100)
- **telegram-edit-fact-check** — Add/update fact-check annotation (requires fact-checker privileges)
- **telegram-delete-fact-check** — Remove fact-check annotation (requires fact-checker privileges)
- **telegram-send-paid-reaction** — Send paid reaction (★ Stars) on a channel post with optional privacy
- **telegram-toggle-paid-reaction-privacy** — Change leaderboard visibility of your paid reaction
- **telegram-get-paid-reaction-privacy** — Get your current default paid reaction privacy setting

### Notes
- `telegram-close-poll`: One-way operation — closed polls cannot be reopened
- `telegram-transcribe-audio`: Premium feature. Non-Premium accounts have limited free trials; `trialRemainsNum` shows count
- `telegram-get-transcription`: Idempotent — returns same transcriptionId with updated text once processing completes
- `telegram-edit-fact-check` / `telegram-delete-fact-check`: Require fact-checker privileges; regular users get permission errors
- `telegram-send-paid-reaction`: Stars are debited from your Telegram balance; `count` range 1-2500
- `telegram-toggle-paid-reaction-privacy`: Per-message toggle (Layer 198 API)

### New helpers (exported from `telegram-client`)
- `summarizePoll(poll, results?)` — summarize a GramJS Poll+PollResults into a compact typed object
- `extractPollMediaFromUpdates(updates)` — extract poll + results from any Updates envelope
- `extractPeerId(peer)` — convert TypePeer to string ID

### Testing
- 29 new mock-only tests (cumulative: 447 total)

## [1.30.0] — 2026-04-24

### Added
- **telegram-send-story** — Publish a photo or video story to your profile or a channel with privacy controls (everyone/contacts/close_friends/selected), period (6-48h), pinning, and no-forward flag. Accepts absolute file path, auto-detects photo/video from extension (jpg/jpeg/png/webp/heic/heif → photo; everything else → video). Caption supports md/html parse mode.
- **telegram-edit-story** — Edit an existing story: replace media, update caption (empty string clears it), or change privacy rules. At least one field (filePath, caption, or privacy) must be provided.
- **telegram-delete-stories** — Delete one or more stories (irreversible; requires `confirm: true`; up to 100 IDs per call). Returns the actually-deleted IDs from Telegram (partial success possible).
- **telegram-react-to-story** — React to a story with an emoji, or remove the reaction by passing empty string `""`.
- **telegram-export-story-link** — Get a shareable `t.me/…` URL for a public story.
- **telegram-read-stories** — Mark stories as seen up to a given story ID (maxId, inclusive). Returns count of newly-seen stories.
- **telegram-toggle-story-pinned** — Pin/unpin stories in profile highlights (Telegram allows up to 3 pinned stories). Returns affected story IDs.
- **telegram-toggle-story-pinned-to-top** — Pin stories to the very top of the pinned row; pass `[]` to clear all top-pinned stories.
- **telegram-activate-stealth-mode** — Hide your story views retroactively (`past: true`) and/or for the next 25 minutes (`future: true`). At least one of past/future must be true. Requires Telegram Premium — non-Premium accounts receive PREMIUM_ACCOUNT_REQUIRED.
- **telegram-get-stories-archive** — Fetch auto-archived (expired) stories from a peer's archive, paginated via `offsetId` + `limit` (1–100, default 50).
- **telegram-report-story** — Report a story via Telegram's multi-step option flow. First call with `option: ""` starts the flow; subsequent calls pass the base64 option bytes from the previous response's `options[n].option` field.
- **telegram-get-discussion-message** — For a channel post with comments enabled, returns the linked discussion-group info: `discussionGroupId`, `discussionMsgId`, `unreadCount`, `readInboxMaxId`, `readOutboxMaxId`, `topMessage`. Use `discussionGroupId` + `discussionMsgId` with `telegram-send-message` (replyTo=discussionMsgId) to post a comment.
- **telegram-get-groups-for-discussion** — List groups eligible to link as discussion group to a channel you admin (channels.GetGroupsForDiscussion). No parameters required.
- **telegram-get-message-read-participants** — List who has read a message in a small group (≤100 members, ≤7 days old). Returns `readers` array with `userId` and `readAt` (ISO timestamp). Returns CHAT_TOO_BIG error for large groups or channels.
- **telegram-get-outbox-read-date** — Get when your recipient read your outgoing private message. Returns `"Read at <ISO date>"` or `"Not read yet"` (maps NOT_READ_YET error to null). Propagates YOUR_PRIVACY_RESTRICTED / USER_PRIVACY_RESTRICTED as errors.

### New helpers in `telegram-helpers.ts`
- `StoryPrivacy` type and `buildStoryPrivacyRules()` — builds GramJS `TypeInputPrivacyRule[]` from privacy enum + allow/disallow user ID lists
- `detectMediaType()` — infers photo/video from file extension (safe default: video)
- `extractStoryIdFromUpdates()` — extracts story ID from SendStory Updates envelope (prefers UpdateStoryID, falls back to UpdateStory)
- `summarizeDiscussionMessage()`, `DiscussionMessageSummary` type
- `summarizeGroupsForDiscussion()`, `GroupsForDiscussionSummary` type
- `summarizeReadParticipants()`, `ReadParticipantsSummary` type
- `summarizeReportResult()`, `ReportResultSummary` type (discriminated union: reported / chooseOption / addComment)

### Notes
- `telegram-activate-stealth-mode` requires Telegram Premium — non-Premium accounts receive PREMIUM_ACCOUNT_REQUIRED
- `telegram-get-message-read-participants` only works for groups ≤100 members and messages ≤7 days old
- `telegram-delete-stories` requires `confirm: true` (irreversible)
- `telegram-send-story`: MediaAreas (venue/reaction/URL tags on the story frame) are not supported in this version
- `telegram-report-story`: Multi-step flow — first call with `option: ""` starts the flow; subsequent calls pass the base64 option bytes from the previous response

### Testing
- 45 new mock-only tests in `src/__tests__/stories-v2.test.ts` (cumulative: 418 total)

## [1.29.0] - 2026-04-23

### Added
- **Phase 5 Block A — Rich media sending (7 new tools)** — functional parity with Telegram UI for content types that could not be sent before.
  - `telegram-send-voice` — send a voice note (OGG/Opus preferred) with optional caption, parseMode, reply/topic. Shows as a waveform UI in the chat.
  - `telegram-send-video-note` — send a round-shaped video message (MP4, square recommended; duration ≤60s enforced client-side, length ≤640px).
  - `telegram-send-location` — send a geographic location; single tool handles both static pins and live-updating locations (`livePeriod` 60–86400 seconds; optional `heading` 1–360°, `proximityRadius` meters).
  - `telegram-send-venue` — send a venue card (title, address, lat/long + optional provider-specific metadata).
  - `telegram-send-contact` — send a contact card (phone number in E.164-like format `^\+?\d{6,15}$`, first name, optional last name and vCard).
  - `telegram-send-dice` — send an animated dice/game emoji (🎲 🎯 🎰 🏀 ⚽ 🎳) and receive the server-rolled value in the response.
  - `telegram-send-album` — send 2–10 grouped photos/videos as a single album message with per-item or album-level caption.
- **Block B — enhancements to existing `telegram-send-message`:**
  - `quoteText` — attach a verbatim quote from the replied-to message (requires `replyTo`). Uses raw `messages.SendMessage` + `InputReplyToMessage.quoteText` under the hood.
  - `effect` — Premium message effect ID (numeric string) attached to the outgoing message.
- **Defence-in-depth for file-path inputs (`isSafeAbsolutePath`)** — all new `filePath` parameters reject:
  - URL schemes (`http:`, `https:`, `file:`, `ftp:`, `data:`, `javascript:`, `ws:`, `wss:`) — no SSRF via GramJS URL-fetching.
  - UNC / SMB shares (`\\server\share`, `//server/share`) — no NTLM-relay from Windows hosts.
  - Path traversal (`..` segments inside an absolute path) — no escape out of the intended directory.
  - POSIX pseudo-filesystems (`/proc`, `/sys`, `/dev`, `/run`) — prevents AI prompt-injection from reading `/proc/self/environ` and leaking env vars / session paths to Telegram.
  - Embedded NUL byte and bare `/` — rejected explicitly.
- **UTF-16 surrogate sanitation on input** — all free-text parameters (message `text`, captions, venue title/address/provider/venueId/venueType, contact name/vCard, quoteText) now strip unpaired surrogates before reaching GramJS's TL encoder. Complements the existing v1.11.1 output-side fix.
- **Shared helpers in `telegram-helpers.ts`:**
  - `buildReplyTo(replyTo?, topicId?)` — construct `InputReplyToMessage` (supports topic root where `replyToMsgId === topicId`).
  - `generateRandomBigInt()` — cryptographically-random 64-bit `long` for TL `randomId`.
  - `extractMessageId(result)` — unified parser across `Api.Updates`, `UpdatesCombined`, `Api.Message`, `UpdateShortSentMessage`, `UpdateNewMessage`, `UpdateNewChannelMessage`.
  - `extractDiceResult(result)` — dice-specific extractor returning `{id, value?}` from `MessageMediaDice`.

### Changed
- `telegram-send-contact`: `phone` field now validated against `^\+?\d{6,15}$` (E.164-like) to reject malformed/hallucinated numbers.
- `telegram-send-venue`: `provider` relaxed from a 2-value enum to a free string (≤32 chars) to match TL `venueProvider: string`.
- `TelegramService.sendMessage()`: gained an optional 6th `extra: { quoteText?, effect? }` parameter. When set, falls back to raw `messages.SendMessage` (high-level `client.sendMessage` does not support these fields). Backward-compatible — existing callers see no change.

### Security
- `quoteText` without `replyTo` now raises a clear error instead of silently dropping the quote.
- GramJS private `_parseMessageText` usage in the quoteText/effect raw path is feature-detected; future GramJS bumps surface a clear "version incompatible" error instead of crashing.
- `effect` ID regex tightened to `^\d{1,19}$` (Int64-safe range).

### Testing
- 371 unit tests (was 322 in v1.28.1, +49). All tests mock-only (no live Telegram connection).
- New coverage: all 8 new/changed service methods, helper edge cases (channel path, combined updates, direct Api.Message, UpdateShortSentMessage), SSRF guard (POSIX/Windows accept + URL/UNC/traversal/pseudo-fs reject), raw-path `sendMessage` with `quoteText` / `effect`.

### Notes & known limitations
- **`telegram-send-video-note` caption omitted** — Telegram UI does not render captions under round video notes; including it here would silently drop.
- **`telegram-send-contact.userId` field dropped** — GramJS 2.26.22 `InputMediaContact` TL schema (Layer 198) has no `userId` slot. The card is standalone; recipients see the number and name, not a link to a Telegram user. Will return once GramJS advances.
- **TTL / self-destruct media** — deferred. Requires raw `InputMediaUploadedPhoto({ttlSeconds})` path which bypasses the high-level `sendFile`; will ship in a follow-up.
- **`telegram-send-voice.duration` removed vs. initial design** — GramJS auto-detects duration from the audio file; letting the AI override it caused the Telegram UI to display wrong playback times.
- **Album mixed photo+video** — GramJS accepts mixed arrays via extension-based detection, but this is not covered by tests; recommend uniform media type per album until a live-test checkpoint confirms.
- **Album flood control** — a 10-item album fans out 10 `messages.UploadMedia` calls inside one rate-limit slot; under heavy contention the later items may still hit `FLOOD_WAIT`. Rate limiter retries apply.

## [1.28.1] - 2026-04-22

### Added
- **`telegram-logout`** — new tool (Auth category, annotated `DESTRUCTIVE`). Fully logs out: calls `auth.LogOut` on Telegram servers (session disappears from Settings → Devices), destroys the GramJS client, deletes the local session file, and clears in-memory state. Takes no parameters. Handles every state cleanly — connected (server revoke + local wipe), disconnected with a session file (local wipe only, with a notice), no session (`fail` "Not logged in"), and `auth.LogOut` throwing (local wipe still happens, with a "check Settings → Devices manually" hint).

### Changed
- **`TelegramService.logOut()` hardened** — server-revoke and client-destroy are now split: a successful `auth.LogOut` returns `true` even if `client.destroy()` throws (previously misreported "not confirmed"). The local wipe is verified post-unlink and throws if the session file survives (e.g. read-only Docker mount), instead of falsely reporting success. File removal now always runs even when server-revoke fails (network error, `AUTH_KEY_UNREGISTERED`).
- **Master cancels active QR login on logout** — a `telegram-logout` request now aborts an in-progress QR login flow before acquiring `globalLock`, instead of queuing behind it for up to 5 minutes.

### Testing
- 322 unit tests (+10 vs v1.28.0) — `hasLocalSession()`, `logOut()` edge cases (connected / disconnected±file / network error / idempotency / FS-throws / destroy-throws-but-revoke-succeeds), and a Master integration test that logout aborts an active login over a real unix socket.

### Notes & known limitations
- In a 3-client FIFO scenario (A holds the lock via login, B queues a tool call, C requests logout), logout correctly aborts A, but B still runs before logout because FIFO order is preserved. A priority-aware queue is deferred.

## [1.28.0] - 2026-04-22

### Added
- **QR login through the IPC daemon** — `mcp-telegram login` now flows through the Master daemon over IPC instead of running as a separate process. The new session reaches the Master's memory immediately, with no editor restart. This fixes the "relogin via `mcp-telegram login`" flavor of `AUTH_KEY_DUPLICATED`/`AUTH_KEY_UNREGISTERED`, where the standalone login wrote a fresh session to disk but the running Master kept the old, now-invalidated auth key in memory and then wiped the just-created session on the next tool call.
  - `IpcClient.loginFlow(onQr)` — streams QR frames as they refresh (~every 10s).
  - `handleLoginStart` on Master — runs `startQrLogin` on the shared `TelegramService`.
  - `GlobalLock` (FIFO mutex) — serializes tool calls with the login flow so other clients queue instead of hitting a stale client mid-relogin.
  - `AbortController` — `socket.on("close")` aborts the QR loop if the CLI is interrupted (Ctrl+C / terminal closed); `globalLock` releases immediately instead of blocking tool calls for up to 5 minutes.
  - Session swap now saves to disk first, then adopts in memory and destroys the previous client — prevents orphan Telegram connections accumulating per relogin.
  - Standalone fallback kept — if no Master is running, `mcp-telegram login` works exactly as before.

### Changed
- **BREAKING (internal IPC only): IPC protocol is now a discriminated union** with a required `type` tag (`tool` / `tool_response` / `login_start` / `login_qr` / `login_done`). A new 1.28.0 client and an older 1.27.x Master cannot talk — restart your editor / Claude Code after upgrading so the Master daemon is replaced. No public API or invocation change. (Parent-crash detection already kills stale Masters in most cases, so this is transparent for VS Code / Claude Desktop users.)

### Fixed
- Socket errors on Master now log to stderr instead of being silently dropped.
- `client.destroy()` in abort branches wrapped in try/catch — guarantees the "QR login aborted" message even if Telegram destroy throws.
- QR render errors (`QRCode.toString` failure) logged to stderr instead of silently dropped.

### Testing
- 312 unit tests (was 288) — new suites for `GlobalLock` (FIFO ordering, double-release safety), Master login (QR URL forwarding, abort on socket close), child-process integration via tsx, `IpcClient.loginFlow`, and IPC discriminated-union / legacy-protocol rejection.

## [1.27.1] - 2026-04-22

### Changed
- Patch release — no new tools, no API changes; pure code-quality and test-coverage work. Refactored `telegram-client.ts` re-exports (eliminates 2 Biome `noUnusedImports` false-positives), replaced unsafe `(e as Error).message` casts with `e instanceof Error` guards in the stats methods, and added `McpRegisteredTool` / `McpServerInternal` types to `ipc-protocol.ts` as a single source of truth (previously duplicated across master.ts and client.ts).

### Testing
- 286 unit tests (+25 vs v1.27.0) — new branch coverage for `wireIpcProxies` (incl. a safety test that the original `TelegramService` handler is never called after wiring), the rate limiter (`throwOnFloodWait`, retry exhaustion, 5xx, GramJS `errorMessage`), and the IPC protocol parser (malformed JSON, blank lines, partial-line buffering, multiple messages per chunk). `rate-limiter.ts` reached 100% statements.

## [1.27.0] - 2026-04-21

### Added
- **Master/Client IPC daemon — fixes `AUTH_KEY_DUPLICATED` across concurrent Claude sessions.** Opening multiple Claude sessions used to spawn separate `mcp-telegram` processes that each connected to Telegram with the same session, which Telegram rejected as a duplicate. Now the first process to start becomes the **Master** (holds the single GramJS connection, listens on a Unix socket at `~/.mcp-telegram/daemon.sock`) and every subsequent process becomes a thin **Client** that proxies tool calls to the Master over the socket — one connection, one auth key, no duplicates. Zero config change; same invocation.
  - New files: `src/lock.ts` (atomic `O_EXCL` PID lockfile + stale-lock detection via `kill -0`), `src/ipc-protocol.ts` (IPC message types + newline-delimited JSON parser), `src/master.ts` (Unix socket server, sequential queue dispatcher), `src/client.ts` (`IpcClient` with timeout + retry, handler proxy).
  - Security: socket file is `chmod 0o600` (owner-only); the session string never leaves the Master process.

### Fixed
- Atomic lock via `O_EXCL` prevents a race when multiple sessions start simultaneously; stale socket from a previous crash is removed before `listen` (no `EADDRINUSE`).
- One-shot connect timeout (not idle) so live connections survive inactivity; 30s IPC call timeout so a stuck Master surfaces a clean error instead of hanging.
- Sequential `drainQueue()` loop for correct concurrent-request handling; `.catch()` on auto-connect to avoid `unhandledRejection`; idempotent cleanup (`cleanedUp` flag) so SIGINT/SIGTERM don't double-release.

## [1.26.0] - 2026-04-20

### Added
- **Phase 2 — Admin Toggles, Customization, Stats (8 tools)**
  - `telegram-toggle-channel-signatures` — toggle post signatures on a channel
  - `telegram-toggle-anti-spam` — toggle native anti-spam in a supergroup (`ban_users` admin)
  - `telegram-toggle-forum-mode` — enable/disable forum mode on a supergroup (disable requires `confirm: true` — destructive, removes all topics)
  - `telegram-approve-join-request` — approve or reject a single chat join request
  - `telegram-toggle-prehistory-hidden` — show/hide pre-history for new supergroup members
  - `telegram-set-chat-reactions` — set allowed reactions on a chat (`all` / `some` / `none`)
  - `telegram-get-broadcast-stats` — channel stats overview (Premium admin may be required; pass `includeGraphs: true` for raw series)
  - `telegram-get-megagroup-stats` — supergroup stats overview (rate-limited by Telegram to ~1 req/30 min per channel)
- **Phase 3 — Inline Bots, Buttons, Real-Time Updates (7 tools)**
  - `telegram-inline-query` — query an inline bot in a chat context (queryId TTL ≈ 1 min)
  - `telegram-inline-query-send` — send an inline bot result by queryId + result id
  - `telegram-press-button` — press a callback button on a message by row/col or raw data
  - `telegram-get-message-buttons` — list a message's reply-markup buttons with indices and types
  - `telegram-get-state` — initialize a polling cursor (`pts`, `qts`, `date`, `seq`)
  - `telegram-get-updates` — fetch global updates since a known cursor via `updates.GetDifference`; returns `{newMessages, deletedMessageIds, otherUpdates, state, isFinal}` and surfaces `DifferenceTooLong` as a history-fallback hint
  - `telegram-get-channel-updates` — per-channel polling via `updates.GetChannelDifference`
  - Cursors are client-owned (stateless server) — the agent stores `{pts, qts, date}` between calls
- **Phase 4 ship — Stories, Boosts, Business (8 tools)**
  - `telegram-get-all-stories` — list stories across peers with pagination state
  - `telegram-get-peer-stories` — list stories posted by one peer (compact, media refs only)
  - `telegram-get-stories-by-id` — fetch specific story items by id
  - `telegram-get-story-views` — list views on your own stories (Premium for full stats)
  - `telegram-get-my-boosts` — list boost slots assigned by your account
  - `telegram-get-boosts-status` — boost status for a channel/supergroup
  - `telegram-get-boosts-list` — list boosters for a channel (admin)
  - `telegram-get-business-chat-links` — list your Telegram Business chat links
- **Phase 4 opt-in (env-gated, 6 tools)** — registered only when the corresponding flag is set:
  - `MCP_TELEGRAM_ENABLE_GROUP_CALLS=1` → `telegram-get-group-call`, `telegram-get-group-call-participants`
  - `MCP_TELEGRAM_ENABLE_STARS=1` → `telegram-get-stars-status`, `telegram-get-stars-transactions`
  - `MCP_TELEGRAM_ENABLE_QUICK_REPLIES=1` → `telegram-get-quick-replies`, `telegram-get-quick-reply-messages`

## [1.25.0] - 2026-04-20

### Added
- **Scheduled messages** — `telegram-get-scheduled`, `telegram-delete-scheduled`
- **Threads & replies** — `telegram-get-replies` for channel post comments
- **Message links** — `telegram-get-message-link` returns public t.me URL for a message
- **Mentions & unread reactions** — `telegram-get-unread-mentions`, `telegram-get-unread-reactions`
- **Translate** — `telegram-translate-message` (requires Telegram Premium)
- **Typing indicator** — `telegram-send-typing` with configurable action
- **Dialog management** — `telegram-archive-chat`, `telegram-pin-chat`, `telegram-mark-dialog-unread`
- **Drafts** — `telegram-save-draft`, `telegram-get-drafts`, `telegram-clear-drafts`
- **Saved Messages dialogs** — `telegram-get-saved-dialogs` for the new per-peer Saved Messages folders
- **Admin log** — `telegram-get-admin-log` for channel/supergroup moderation history
- **Reactions catalog** — `telegram-set-default-reaction`, `telegram-get-top-reactions`, `telegram-get-recent-reactions`
- **Chat permissions** — `telegram-set-chat-permissions` for default banned rights
- **Slow mode** — `telegram-set-slow-mode` for supergroups
- **Forum topics CRUD** — `telegram-create-topic`, `telegram-edit-topic`, `telegram-delete-topic`
- **Web page preview** — `telegram-get-web-preview` to inspect link previews before sending

### Fixed
- `telegram-set-chat-permissions` now merges with the chat's current `defaultBannedRights` — omitted flags keep their current state instead of being silently cleared
- `telegram-clear-drafts` requires `chatId` (single-chat) or `confirmAllChats: true` to wipe drafts account-wide, preventing accidental loss of all drafts in one call
- `telegram-get-unread-mentions` and `telegram-get-unread-reactions` are now annotated as `WRITE` — they mark the listed items as read on the server
- `telegram-translate-message` is now annotated as `WRITE` (consumes Premium translate quota); `toLang` is validated against an ISO-639 / locale pattern and `messageIds` is capped at 1–100 positive integers
- `telegram-delete-scheduled` caps `messageIds` at 1–100 positive integers
- `telegram-set-default-reaction` validates `emoji` length (1–8 characters)
- `telegram-get-web-preview` rejects non-`http(s)` URLs, preventing use as an SSRF proxy
- `telegram-send-typing` throttles non-`cancel` actions to once per 10 seconds per chat
- `telegram-get-saved-dialogs` no longer returns a hard-coded `unreadCount: 0`
- `telegram-create-topic` now reads the new topic ID from `UpdateNewChannelMessage` (authoritative) and fails loudly if neither source is available
- `telegram-save-draft` drops `replyTo` when the draft text is empty, avoiding `MESSAGE_EMPTY` errors when clearing drafts
- Removed unused `chatMap` build in `getAdminLog`

## [1.24.1] - 2026-04-20

### Changed
- Dependencies bumped to latest: `@modelcontextprotocol/sdk` 1.28.0 → 1.29.0, `dotenv` 17.3.1 → 17.4.2, `@biomejs/biome` 2.4.9 → 2.4.12, `typescript` 6.0.2 → 6.0.3, `@types/node` 25.5.0 → 25.6.0
- `biome.json` migrated to schema 2.4.12

## [1.24.0] - 2026-04-06

### Added
- **Sticker tools** — 5 new tools (59 total): `telegram-get-sticker-set`, `telegram-search-sticker-sets`, `telegram-get-installed-stickers`, `telegram-send-sticker`, `telegram-get-recent-stickers`
- **Pre-built binaries** — zero-dependency standalone executables for Linux (x64/ARM64), macOS (x64/ARM64), Windows (x64)
- **Documentation site** — VitePress-based docs at overpod.github.io/mcp-telegram with i18n (English, Russian, Chinese)

## [1.23.0] - 2026-04-05

### Added
- 11 new tools (22 total): `telegram-send-reaction`, `telegram-edit-message`, `telegram-delete-message`, `telegram-forward-message`, `telegram-mark-as-read`, `telegram-get-dialogs`, `telegram-get-chat-info`, `telegram-send-file`, `telegram-add-contact`, `telegram-create-poll`, `telegram-manage-topics`
- Account management tools: `telegram-get-sessions`, `telegram-terminate-session`, `telegram-set-privacy`, `telegram-set-auto-delete`, `telegram-update-profile`
- Better entity resolution for channels and supergroups

## [1.22.0] - 2026-04-01

### Added
- `TelegramService.setTyping(chatId, action?)` — send typing indicators with 10 action types: `typing`, `cancel`, `record_video`, `upload_video`, `record_audio`, `upload_audio`, `upload_photo`, `upload_document`, `choose_sticker`, `game_play` (#17)
- `TelegramService.getMessageById(chatId, messageId)` — fetch a single message by ID, returns formatted message object or `null`. Uses GramJS `ids` filter for exact lookup (#17)

## [1.21.0] - 2026-04-01

### Added
- `TelegramService.getClient()` — public accessor for the underlying GramJS `TelegramClient` instance, enabling event handlers like `NewMessage` for real-time listeners (#17)

## [1.20.0] - 2026-03-31

### Added
- **Rate limiting & retry** — automatic FLOOD_WAIT handling, network error recovery with exponential backoff (`src/rate-limiter.ts`)
- `send-message` now returns `messageId` in the response (`Message sent to @user [#12345]`), enabling send → edit workflows (closes #16)
- Rate limiter unit tests (7 tests in `src/__tests__/rate-limiter.test.ts`)

### Changed
- `sendMessage()` return type changed from `void` to `Api.Message | Api.UpdateShortSentMessage | undefined`
- Write methods (`sendMessage`, `sendFile`, `editMessage`, `deleteMessages`) are now rate-limited with automatic retry on transient errors

## [1.19.0] - 2026-03-30

### Added
- Docker support for containerized deployment
- Non-blocking startup behavior
- Local QR code fallback for authentication
- Automated test infrastructure with Node.js test runner
- CI workflow to publish Docker images to GitHub Container Registry

### Changed
- Added pnpm-lock.yaml for better dependency management

## [1.18.0] - 2026-03-28

### Added
- New `telegram-get-my-role` tool to check user's role in a chat
- Role information in `telegram-get-chat-members` results

## [1.17.0] - 2026-03-28

### Added
- Chat resolution by display name (not just ID or username)

### Changed
- Updated documentation to replace static tool list with auto-discovery note
- Improved project structure documentation

## [1.16.0] - 2026-03-28

### Added
- Group management tools: invite, kick, ban, edit, leave
- Admin management capabilities

## [1.15.0] - 2026-03-28

### Added
- `telegram-create-group` tool for creating new groups

### Fixed
- Documented `AUTH_KEY_DUPLICATED` error handling

## [1.14.0] - 2026-03-28

### Added
- SOCKS5 proxy support for Telegram connections
- MTProxy support for Telegram connections

### Changed
- Updated Biome to 2.4.9 with new config schema
- Sorted imports for Biome compliance
- Added proxy documentation to README

## [1.13.0] - 2026-03-26

### Changed
- Refactored tools into modular files organized by category

## [1.12.0] - 2026-03-26

### Changed
- Migrated to `registerTool()` API with tool annotations

## [1.11.1] - 2026-03-25

### Fixed
- Sanitized unpaired UTF-16 surrogates in tool responses

### Changed
- Upgraded TypeScript to 6.0
- Updated README with missing tools

## [1.11.0] - 2026-03-23

### Added
- Full reactions support: read, send multiple reactions, get detailed info

### Changed
- Included message ID in all message-reading tool outputs

## [1.10.1] - 2026-03-22

### Fixed
- Message ID now included in all message-reading tool outputs

## [1.10.0] - 2026-03-20

### Added
- Enhanced `telegram-get-profile` with birthday, business, and premium data
- New `telegram-get-profile-photo` tool
- Global message search capability
- Enriched chat search results

## [1.9.0] - 2026-03-18

### Added
- Forum Topics support
- Per-topic unread count for forum groups
- Secure session storage with configurable path
- Multiple accounts support

### Fixed
- Per-topic unread sum calculation for forum groups

### Changed
- Updated session path and security documentation
- Upgraded GitHub Actions to v6
- Replaced Node 20 with Node 24 in CI
- Updated Biome to 2.4.7 and @types/node to 25.5.0

## [1.8.1] - 2026-03-19

### Fixed
- Redirected console.log to stderr to prevent MCP JSON-RPC corruption

### Changed
- Updated dependencies (Biome 2.4.8)

## [1.8.0] - 2026-03-18

### Added
- Secure session storage with configurable path via SESSION_PATH environment variable

### Changed
- Updated session path and security information in README

## [1.7.0] - 2026-03-16

### Added
- CI workflow to publish to GitHub Packages alongside npm
- Manual workflow dispatch trigger for publishing

## [1.6.0] - 2026-03-16

### Added
- Contact request management
- Block/unblock users
- Report spam functionality
- Add contact tool
- ChatGPT to list of supported clients

### Changed
- Removed hardcoded tool counts from README and package.json
- Updated Biome to 2.4.7 and @types/node to 25.5.0

## [1.5.0] - 2026-03-16

### Added
- Reactions support
- Scheduled messages
- Polls creation and management
- `telegram-join-chat` tool for joining groups and channels

### Changed
- Updated README with new tool documentation
- Increased tool count to 24

## [1.4.0] - 2026-03-15

### Added
- Glama.ai MCP catalog verification (glama.json)
- Smithery MCP catalog listing (smithery.yaml)
- Demo GIF and badges to README
- Hosted version link

### Fixed
- Removed PNG file save from CLI QR login

### Changed
- Updated README with Glama MCP server badge

## [1.3.1] - 2026-03-12

### Fixed
- Use `destroy()` instead of `disconnect()` to stop GramJS update loop
- Adopt QR login client directly instead of destroy+reconnect flow
- Destroy GramJS client in `logOut()` and `startQrLogin()` to stop update loop

## [1.3.0] - 2026-03-12

### Added
- `logOut()` method for complete Telegram session termination

## [1.2.0] - 2026-03-11

### Added
- `downloadMediaAsBuffer` for serverless media download
- Library exports and declaration types
- Date filters for messages
- Comprehensive README for v1.0

### Fixed
- MIME type detection from magic bytes in `downloadMediaAsBuffer`
- Made `saveSession` resilient to file write errors in Docker

### Changed
- Use `GetFullChannel`/`GetFullChat` for complete chat information
- Improved `telegram-login` for Claude Desktop users
- Added npm publishing support and GitHub Actions CI/CD

## [1.1.0] - 2026-03-11

### Added
- Contact management tools
- Chat members listing
- User profile retrieval
- Chat type filter
- Media tools (send, download, get info)
- Pin/unpin messages
- Markdown support
- Media information in messages
- Unread counts
- Mark messages as read
- Forward messages
- Edit messages
- Delete messages
- Detailed chat information
- Pagination support

## [1.0.0] - 2026-03-10

### Added
- Initial release: MCP server for Telegram userbot
- Basic message reading and sending
- Chat listing
- Authentication via phone number and QR code
- Session persistence
- GramJS/MTProto integration

[Unreleased]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.24.0...HEAD
[1.24.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.23.0...v1.24.0
[1.23.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.22.0...v1.23.0
[1.22.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.21.0...v1.22.0
[1.21.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.20.0...v1.21.0
[1.20.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.19.0...v1.20.0
[1.19.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.18.0...v1.19.0
[1.18.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.16.0...v1.17.0
[1.16.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.11.1...v1.12.0
[1.11.1]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.10.1...v1.11.0
[1.10.1]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.10.0...v1.10.1
[1.10.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/mcp-telegram/mcp-telegram/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/mcp-telegram/mcp-telegram/releases/tag/v1.0.0
