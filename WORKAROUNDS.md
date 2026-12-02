# MultiHog Companion — Upstream Defect & Workaround Registry (`WORKAROUNDS.md`)

> **Purpose:** Document every defect, race condition, architectural omission, or hazard in upstream MultiHog DnD (or SillyTavern) that MultiHog Companion must safely work around.
> Because upstream MultiHog DnD is strictly read-only, Companion implements **prosthetic shims, preflight sanitizers, and interceptors** to ensure campaign stability.
> This catalog tracks **why each workaround exists, what breaks if it is removed, and what upstream would need to change for it to be retired**.

---

## 1. Workaround Architecture & The 4-Way Reference Web

```
┌─────────────────────────────────┬─────────────────────────────────┐
│       WHAT ARE WE DOING?        │       HOW IS IT WIRED?          │
│            (Intent)             │          (Mechanism)            │
├─────────────────────────────────┼─────────────────────────────────┤
│ FEATURES.md                     │ LISTENERS.md                    │
│ • User-facing capabilities      │ • Event Bus (eventSource.on)    │
│ • Ruleset engine (PbtA)         │ • DOM Delegation ($(doc).on)    │
│ • Concierge Session Zero        │ • Debounce & Settlement Timers  │
│ • Relationship Narrative Sync   │ • Coordinator Pipelines         │
├─────────────────────────────────┼─────────────────────────────────┤
│ WORKAROUNDS.md (This File)      │ MONKEYPATCHES.md                │
│ • Upstream defects & hazards    │ • ADRs for runtime hijacking    │
│ • Why upstream is broken/risky  │ • window.fetch interception     │
│ • Blast radius if unmitigated   │ • generateRaw API wrapping      │
│ • Upstream retirement criteria  │ • In-memory settings rewriting  │
└─────────────────────────────────┴─────────────────────────────────┘
```

---

## 2. Workaround Summary Matrix

| Workaround ID | Title / Target Defect | Severity / Risk | Associated Feature | Associated Mechanism | Retirement Feasibility |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **WRK-01** | **Synthetic Cartridge Ruleset Injection** | 🔴 **HIGH**: Upstream lacks any cartridge/ruleset plugin interface. | [`FEAT-01 (PbtA Cartridge)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine) | [`ADR-MP-01 (window.fetch)`](./MONKEYPATCHES.md#adr-mp-01-synthetic-pbta-ruleset-injection-via-windowfetch) | Medium (Requires upstream plugin loader). |
| **WRK-02** | **Character Creator Macro Poisoning & AST Syntax Errors** | 🟡 **MODERATE**: Upstream prompt contains literal `{{char}}`, `{{user}}`, `{{...}}`. | [`FEAT-06 (NameRAG)`](./FEATURES.md#feat-06-namerag-diverse-protagonist--npc-generator)<br>QuickStart / Card Gen | [`ADR-MP-07 (generateRaw)`](./MONKEYPATCHES.md#adr-mp-07-outgoing-prompt-macro-syntax-sanitizer-generateraw-interception)<br>[`DOM-01a / DOM-01b`](./LISTENERS.md#dom-01a) | High (Upstream escapes its prompt strings). |
| **WRK-03** | **Stock D&D Settings Pollution & Prompt Bleed** | 🟡 **MODERATE**: Upstream shares single global `stockPrompts` object. | [`FEAT-01 (PbtA Cartridge)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine)<br>Standard D&D Play | [`ADR-MP-05 (stockPrompts)`](./MONKEYPATCHES.md#adr-mp-05-in-memory-upstream-settings-cleansing-stockprompts-mutation)<br>[`EVT-04`](./LISTENERS.md#evt-04-chat_changed-coordinator--phase-2-reconciled)<br>[`DOM-01a / DOM-01b`](./LISTENERS.md#dom-01a) | High (Upstream scopes prompts by chat). |
| **WRK-04** | **Chat Rename Inversion & Partition Reset Race** | 🔴 **CRITICAL**: ST reloads chat before firing `CHAT_RENAMED`. | [`FEAT-05 (Lorebook Sync)`](./FEATURES.md#feat-05-dynamic-campaign-lorebook-sync) | [`ADR-MP-06 (Restart Flag)`](./MONKEYPATCHES.md#adr-mp-06-cross-tick-campaign-restart-coordination-flag)<br>[`EVT-02 (makeFirst)`](./LISTENERS.md#evt-02-chat_renamed-adventure-rename-guard)<br>[`EVT-03 (Debounce)`](./LISTENERS.md#evt-03-chat_renamed-lorebook-auto-sync) | Low (Core ST event ordering contract). |
| **WRK-05** | **Unstarted Chat Premature Sync & LLM Triggering** | 🟡 **MODERATE**: Upstream runs background passes on blank chats. | [`FEAT-04 (Rel Sync)`](./FEATURES.md#feat-04-relationship-narrative-sync)<br>[`FEAT-01 (PbtA Cartridge)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine) | [`adventure-chat.js`](./adventure-chat.js) (`isChatClean`, `isAdventureActive`)<br>[`EVT-04`](./LISTENERS.md#evt-04-chat_changed-coordinator--phase-2-reconciled) | High (Upstream adds `isAdventureActive()` check). |
| **WRK-06** | **Historical CYOA Context Poisoning [RETIRED]** | ⚪ **RETIRED**: Defer to upstream MultiHog's native `stripOldChoicesFromPrompt`. | [`FEAT-03 (CYOA On-Demand Engine)`](./FEATURES.md#feat-03-cyoa-on-demand-choice-engine--instant-auto-repair) | Retired ([`EVT-12`](./LISTENERS.md#evt-12-chat_completion_prompt_ready-retired-formerly-outgoing-cyoa-prompt-sanitizer)) | Retired (Upstream native feature). |
| **WRK-07** | **Truncated Message Stop Button Choice Injection** | 🟡 **MODERATE**: ST emits message rendered on user stop click. | [`FEAT-03 (CYOA On-Demand Engine)`](./FEATURES.md#feat-03-cyoa-on-demand-choice-engine--instant-auto-repair) | [`EVT-10 (GENERATION_STOPPED)`](./LISTENERS.md#evt-10-generation_stopped-cyoa-stop-guard--aborted-message-shield)<br>[`DOM-06 (Capture Stop)`](./LISTENERS.md#dom-06) | Low (SillyTavern event design choice). |
| **WRK-08** | **Level-Up, Permadeath & Paragraph Fusion Footer Shield** | 🟡 **MODERATE**: Protocol pause collision & 0px footer crushing on single newline. | [`FEAT-03 (CYOA On-Demand Engine)`](./FEATURES.md#feat-03-cyoa-on-demand-choice-engine--instant-auto-repair) | [`style.css`](./style.css)<br>[`cyoa-safety-net.js`](./cyoa-safety-net.js) | Medium (Upstream scopes button CSS rules). |
| **WRK-09** | **FAE State Tracker Party Block Stripping** | 🟡 **MODERATE**: Upstream mergeMemo appends [PARTY] even when modules.party is disabled. | [`FEAT-01 (PbtA Cartridge)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine) | [`fae-state-sync.js`](./fae-state-sync.js) (`reconcileFaeMemoAfterTurn`)<br>[`EVT-08`](./LISTENERS.md#evt-08-settings_updated-ruleset--state-sync-coordinator) | High (Upstream guards `mergeMemo` by `settings.modules`). |
| **WRK-10** | **Empty Character Directory Chat Listing Exception** | 🔴 **CRITICAL**: Upstream `listExistingSillyTavernChatIds` aborts orphaned lorebook cleanup on `{ error: true }`. | Upstream Chat Deletion & Cleanup | [`ADR-MP-01 (window.fetch)`](./MONKEYPATCHES.md#adr-mp-01-synthetic-pbta-ruleset-injection-via-windowfetch)<br>[`history-integrity-guard.js`](./history-integrity-guard.js) (`scrubDuplicateChatStateKeys`) | High (Upstream handles non-array responses gracefully). |
| **WRK-11** | **Cross-Adventure Router Key Leak & Global `pinnedRouterKeys` Bleed** | 🔴 **HIGH**: Upstream injects `activeRouterKeys` without campaign scoping and omits `pinnedRouterKeys` from per-chat persistence. | [`FEAT-05 (Lorebook Sync)`](./FEATURES.md#feat-05-dynamic-campaign-lorebook-sync)<br>[`FEAT-02 (Concierge)`](./FEATURES.md#feat-02-concierge-session-zero--living-world-dossier) | [`router-key-isolation.js`](./router-key-isolation.js)<br>[`EVT-04`](./LISTENERS.md#evt-04-chat_changed-coordinator--phase-2-reconciled)<br>[`EVT-08`](./LISTENERS.md#evt-08-settings_updated-ruleset--state-sync-coordinator) | High (Upstream scopes `activeRouterKeys` and partitions `pinnedRouterKeys`). |

---

## 3. Comprehensive Workaround Specifications

### WRK-01: Synthetic Cartridge Ruleset Injection (Missing Upstream Plugin API)

* **Target Surface:** Upstream MultiHog Rulebook Loader (`pbta-companion-bridge.js`)
* **Associated Feature:** [`FEAT-01 (PbtA Cartridge Engine)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine)
* **Associated Mechanisms:** [`ADR-MP-01 (window.fetch Interception)`](./MONKEYPATCHES.md#adr-mp-01-synthetic-pbta-ruleset-injection-via-windowfetch)

#### The Upstream Defect
Upstream MultiHog hardcodes an HTTP `fetch('.../multihogDnDdoc.md')` to load its core ruleset, moves, and prompts. Upstream provides **no plugin architecture, cartridge interface, or settings option** to supply custom tabletop systems (such as Powered by the Apocalypse, Blades in the Dark, or custom narrative rulesets).

#### Companion Mitigation
Companion intercepts `window.fetch`. When a request matches `multihogDnDdoc.md` and the active chat has an active PbtA or FAE cartridge, Companion synthesizes a dynamic markdown document compiling PbtA moves or FAE 4dF attrition mechanics, and returns it inside a synthetic `Response` object.

#### Blast Radius If Removed
PbtA and FAE campaigns will revert to standard D&D 5e mechanics: character sheets will demand HP/D&D stats, narrative moves/attrition will stop resolving, and dice rolls will expect d20 instead of 2d6 or 4dF.

#### Retirement Criteria
Upstream MultiHog provides an official Cartridge / System Provider API (e.g., `registerRulesetProvider(fn)`).

---

### WRK-02: Character Creator Macro Poisoning & AST Syntax Errors (Upstream Prompt Defect)

* **Target Surface:** Upstream `character-creator.js` (lines 855, 1347, 1475, 1478, 1521)
* **Associated Feature:** QuickStart, Character Creator, [`FEAT-06 (NameRAG)`](./FEATURES.md#feat-06-namerag-diverse-protagonist--npc-generator)
* **Associated Mechanisms:** [`ADR-MP-07 (generateRaw Wrapper)`](./MONKEYPATCHES.md#adr-mp-07-outgoing-prompt-macro-syntax-sanitizer-generateraw-interception), [`DOM-01a / DOM-01b`](./LISTENERS.md#dom-01a)

#### The Upstream Defect
In `character-creator.js`, upstream embeds negative prompt instructions for the LLM:
`- CRITICAL: Never output template macro strings such as {{char}}, {{user}}, or any other {{...}} placeholders. Always replace them with the actual character's name or a fitting proper name.`
When upstream calls `sendStateRequest`, SillyTavern routes the prompt through `generateRaw` $\to$ `createRawPrompt()` $\to$ `substituteParams()`.
1. **MacroEngine Crash / Warning**: SillyTavern's Chevrotain parser treats `{{...}}` as invalid macro syntax, logging `MacroDiagnostics.js:198 [Macro] Warning: Parsing errors detected` on every QuickStart run.
2. **Prompt Corruption**: `substituteParams()` expands `{{char}}` and `{{user}}` into the current character and player names, accidentally instructing the LLM never to output the character's or player's real name!

#### Companion Mitigation
Companion wraps `globalThis.SillyTavern.getContext().generateRaw` (`ADR-MP-07`). Outgoing system and prompt strings are inspected: `{{...}}`, `{{char}}`, and `{{user}}` inside meta-instruction contexts are neutralized with a zero-width space (`{\u200B{`), preventing Chevrotain parser errors and unintended expansion while remaining 100% invisible to the downstream LLM.

#### Blast Radius If Removed
* Console flooded with `MacroDiagnostics.js:198` parsing warnings during QuickStart and Character Creator runs.
* LLMs receive corrupted negative instructions forbidding real protagonist names in generated bios.

#### Retirement Criteria
Upstream MultiHog escapes its instruction literals or SillyTavern provides a `raw: true` prompt bypass.

---

### WRK-03: Stock D&D Settings Pollution & Prompt Bleed (Upstream Shared State Defect)

* **Target Surface:** Upstream Shared Settings (`extensionSettings.rpg_tracker.stockPrompts`)
* **Associated Feature:** [`FEAT-01 (PbtA Cartridge Engine)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine)
* **Associated Mechanisms:** [`ADR-MP-05 (stockPrompts Mutation)`](./MONKEYPATCHES.md#adr-mp-05-in-memory-upstream-settings-cleansing-stockprompts-mutation), [`EVT-04`](./LISTENERS.md#evt-04-chat_changed-coordinator--phase-2-reconciled), [`DOM-01a / DOM-01b`](./LISTENERS.md#dom-01a)

#### The Upstream Defect
Upstream MultiHog stores all system prompts in a single shared object: `extensionSettings.rpg_tracker.stockPrompts`. When running a PbtA or FAE campaign, Companion writes custom system prompts into this object. When the user later switches to a standard D&D 5e chat or opens the QuickStart drawer, stale PbtA or FAE instructions remain in `stockPrompts` and contaminate D&D gameplay and character creation.

#### Companion Mitigation
Companion executes deterministic preflight cleansing and modular system isolation:
1. `EVT-04` (`runChatChangedCoordinator`) sanitizes `stockPrompts` on chat switch.
2. `DOM-01a` and `DOM-01b` intercept QuickStart and Character Creator buttons to purge stale PbtA and FAE prompts before character generation commences.
3. Modular `ConciergeSystemAdapter` (`concierge-system-base.js`, `systemRegistry`) isolates cartridge injection, draft storage (`mhc_concierge_draft_{ruleset}`), and live memo state merging per ruleset, preventing cross-engine bleeding.

#### Blast Radius If Removed
Standard D&D campaigns will intermittently receive PbtA or FAE directives, causing narrator hallucinations, broken character creation, and stat mismatches.

#### Retirement Criteria
Upstream MultiHog scopes its `stockPrompts` per chat partition rather than globally.

---

### WRK-04: Chat Rename Inversion & Partition Reset Race (SillyTavern / Upstream Race Condition)

* **Target Surface:** SillyTavern Chat Switch vs Upstream Partition Migration (`script.js:renameChat`)
* **Associated Feature:** [`FEAT-05 (Dynamic Lorebook Sync)`](./FEATURES.md#feat-05-dynamic-campaign-lorebook-sync)
* **Associated Mechanisms:** [`ADR-MP-06 (_mhcPendingFreshRestart Flag)`](./MONKEYPATCHES.md#adr-mp-06-cross-tick-campaign-restart-coordination-flag), [`EVT-02 (makeFirst Priority)`](./LISTENERS.md#evt-02-chat_renamed-adventure-rename-guard), [`EVT-03 (150ms Settlement Window)`](./LISTENERS.md#evt-03-chat_renamed-lorebook-auto-sync)

#### The Upstream Defect
In SillyTavern's `renameChat()` (`script.js`), it executes `await reloadCurrentChat()` *before* emitting `CHAT_RENAMED`. This means `CHAT_CHANGED` fires *first*, momentarily presenting an unmigrated partition to upstream MultiHog. Upstream risks seeing an unfamiliar key and initializing a blank partition, wiping campaign state.

#### Companion Mitigation
1. `adventure-chat.js` hooks `CHAT_RENAMED` using `eventSource.makeFirst` (`EVT-02`) at T+0ms to re-arm the partition proof (`runtimeState.pendingUnseenChatReset = { oldId, newId }`) *before* upstream's listener runs.
2. `index.js` listens to `CHAT_RENAMED` via standard FIFO (`EVT-03`) with a 150ms debounce, allowing upstream file writes to settle before scanning and cloning lorebooks.

#### Blast Radius If Removed
Renaming an adventure chat will intermittently wipe the campaign partition or cause Lorebook Sync to clone against a half-written partition file on disk.

#### Retirement Criteria
SillyTavern emits `CHAT_RENAMED` *before* reloading the chat DOM, or exposes an atomic chat rename lifecycle hook.

---

### WRK-05: Unstarted Chat Premature Sync & LLM Triggering (Upstream Premature Activation Defect)

* **Target Surface:** MultiHog Background Workers on New Chats (guarded by `adventure-chat.js`)
* **Associated Feature:** [`FEAT-04 (Relationship Sync)`](./FEATURES.md#feat-04-relationship-narrative-sync), [`FEAT-01 (PbtA Cartridge Engine)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine)
* **Associated Mechanisms:** [`adventure-chat.js`](./adventure-chat.js) (`isChatClean`, `isAdventureActive`), [`EVT-04`](./LISTENERS.md#evt-04-chat_changed-coordinator--phase-2-reconciled)

#### The Upstream Defect
When a user opens a brand new, empty chat before generating Turn 1, background listeners and auto-sync systems in MultiHog and extensions attempt to evaluate party rosters, relationship meters, and auto-apply prompts against an empty message array. This triggers unnecessary LLM calls and writes default state into unstarted sessions.

#### Companion Mitigation
Companion provides `isChatClean()` and `isAdventureActive()` guards in `adventure-chat.js`. Blank unstarted chats (0 user messages and no explicit character/campaign state owned by that chat partition) are strictly suppressed from firing background scans, while Turn-0 chats where Character Creator or PbtA Session Zero has already initialized a character (`playerCharacter.name`, `pbtaCampaignDossier`, `companionDossier`, or `[CHARACTER]` memo owned by the active chat) are recognized as active so Persona & Portrait Sync can run immediately.

#### Blast Radius If Removed
Switching to an empty chat triggers ghost LLM requests, consumes user token budget, and generates unrequested relationship metadata before the story begins.

#### Retirement Criteria
Upstream MultiHog explicitly checks `isAdventureActive()` before triggering background passes.

---

### WRK-06: Historical CYOA Context Poisoning (Host LLM Hallucination Trap) [RETIRED]

* **Target Surface:** SillyTavern Chat History Context Window
* **Status:** 🔴 **RETIRED**.
* **Associated Feature:** [`FEAT-03 (CYOA On-Demand Choice Engine & Instant Auto-Repair)`](./FEATURES.md#feat-03-cyoa-on-demand-choice-engine--instant-auto-repair)
* **Associated Mechanisms:** Retired ([`EVT-12`](./LISTENERS.md#evt-12-chat_completion_prompt_ready-retired-formerly-outgoing-cyoa-prompt-sanitizer), formerly part of `ADR-MP-03`).

#### Upstream Resolution & Retirement
Upstream MultiHog provides built-in context pruning via `cyoaConfig.stripOldChoicesFromPrompt` ([`cyoa-prompt-history.js`](file:///var/home/dlittle/ai-stack/sillytavern-test/extensions/SillyTavern-MultihogDnDFramework/src/features/cyoa-prompt-history.js)). Furthermore, MultiHog Companion's CYOA subsystem transitioned to a purely on-demand architecture (Wand Menu `DOM-07` and slash commands `/cyoafix` / `/cyoagen`), eliminating automated background multi-stage pipelines. 

Companion retired its runtime regex prompt-stripping interceptors to:
1. Defer to upstream MultiHog's native handling of CYOA prompt history.
2. Eliminate fragile regular expressions matching conversational prose (`What do you do?`) that risked mutilating legitimate story narrative and dialogue.
3. Keep Companion strictly adhering to the architectural principle of **only making necessary changes to the host framework**.

---

### WRK-07: Truncated Message Stop Button Choice Injection (Host Post-Stop Event Hazard)

* **Target Surface:** SillyTavern Post-Stop Event Bus (`script.js:stopGeneration`)
* **Associated Feature:** [`FEAT-03 (CYOA On-Demand Choice Engine)`](./FEATURES.md#feat-03-cyoa-on-demand-choice-engine--instant-auto-repair)
* **Associated Mechanisms:** [`EVT-10 (GENERATION_STOPPED)`](./LISTENERS.md#evt-10-generation_stopped-cyoa-stop-guard--aborted-message-shield), [`DOM-06 (Capture Phase Stop Listener)`](./LISTENERS.md#dom-06)

#### The Host Event Hazard
When a user clicks Stop mid-turn, SillyTavern halts streaming and commits the truncated partial message to the chat DOM. **Crucially, SillyTavern then proceeds to emit `CHARACTER_MESSAGE_RENDERED` and `GENERATION_ENDED` for that partial message!** A choice generator that interprets the absence of choices as a failure would fire an unwanted LLM call to append buttons to an aborted, incomplete sentence. Since the CYOA subsystem is now on-demand (Wand / slash commands), the remaining exposure is an in-flight generation, or a non-forced invocation against the truncated turn.

#### Companion Mitigation
1. `EVT-10` (`GENERATION_STOPPED`) sets `_wasGenerationStopped = true` at T+0ms and aborts any in-flight on-demand CYOA generation.
2. `DOM-06` uses native capture-phase event listening on `.mes_stop` (and the CYOA cancel button) to instantly sever in-flight CYOA controllers before upstream's click handlers run.
3. `coordinateCyoaForMessage` checks `_wasGenerationStopped` and drops non-forced choice processing on stopped turns (an explicit forced Wand/slash invocation clears the flag and proceeds).

#### Blast Radius If Removed
Clicking Stop aborts the narrator streaming text, but an in-flight choice generation completes and injects interactive buttons onto an abandoned, half-formed sentence.

#### Retirement Criteria
SillyTavern suppresses post-generation message events when generation is terminated via `stopGeneration()`.

---

### WRK-08: Level-Up & Permadeath Pause Protocol Shield

* **Target Surface:** Upstream `<level_up_protocol>` (`constants.js#L515`), Deceased Character States, Upstream `.mes_text p:has(> button:nth-of-type(2))` CSS (`style.css:10230`), and SillyTavern Markdown Single-Newline Paragraph Merging
* **Associated Feature:** [`FEAT-03 (CYOA On-Demand Choice Engine)`](./FEATURES.md#feat-03-cyoa-on-demand-choice-engine--instant-auto-repair)
* **Associated Mechanisms:** [`style.css`](./style.css) (CSS Safety Net), [`cyoa-safety-net.js`](./cyoa-safety-net.js) (`isLevelUpPending`, `isProtagonistDead`, `ensureBlankLineBeforeChoices`, `repairMixedFooterAndChoicesInChat`, `splitMixedFooterAndChoicesInDOM`), [`fae-ruleset.js`](./fae-ruleset.js), [`pbta-ruleset.js`](./pbta-ruleset.js)

#### The Upstream Defect / Protocol Collision
This workaround provides multi-hazard protection across two primary failure vectors:

##### Vector A: Level-Up & Permadeath Pause Protocol Collision
Upstream MultiHog's `<level_up_protocol>` commands the narrator to immediately halt story progression when an XP milestone is crossed mid-output:
1. *"Finish the current sentence only — do not continue the narrative."*
2. *"Insert: `--- \n ⬆ LEVEL UP — Now Level [X]... → Awaiting your choice before the story continues. \n ---`"*
3. *"Output nothing after this block; pause until the player responds."*
4. *"Never auto-resolve or narrate past a pending level-up."*

Because the narrator obeys protocol and outputs zero `<choices>` markup, a Wand / slash CYOA invocation (`FEAT-03`) on that turn would see "no choices", generate fresh ones, and append standard story actions (e.g. `<button>⚔️ Press on into the crypt</button>`), tempting players to click a story action and narrate past the pending level-up without applying stat/feat advancements. A similar collision occurs when a character suffers permanent death (`Status: Dead`), where on-demand CYOA generation would produce death saving throw choices for an already deceased character.

##### Vector B: CYOA Paragraph Fusion & Zero-Pixel Footer Collision
When the LLM outputs narrative prose followed by a two-line italicized status/location footer (e.g. `*(Health: 10/10) | ...*\n*[08:00 AM], Day 1*`) and then `<choices>` with only a single newline (`\n`) instead of a blank line (`\n\n`), SillyTavern's Markdown parser (Showdown) treats the lines as a contiguous paragraph and merges the `<em>` footer nodes and `<button>` elements into the exact same `<p>` tag.
Upstream MultiHog applies `.mes_text p:has(> button:nth-of-type(2)) { font-size: 0 !important; line-height: 0 !important; }` to collapse Chromium whitespace between buttons. Because the footer is trapped inside the same `<p>`, it inherits `font-size: 0 !important; line-height: 0 !important;`, crushing the status/location footer to 0px and making it completely invisible to the user.

#### Companion Mitigation
1. **Level-Up Guard (`isLevelUpPending`)**: Detects `⬆ LEVEL UP`, `Awaiting your choice before the story continues`, or PbtA `Level Up! Choose an Advance:`. If detected (and the call is not `force`d), CYOA generation is safely paused, returning `false` with zero LLM overhead.
2. **Permadeath Guard (`isProtagonistDead`)**: Scans `[CHARACTER]` for `Status: Dead/Deceased/Slain/Killed`. If true, button generation is completely suppressed, preserving the final ending narrative.
3. **CSS Safety Net (`style.css`)**: Injects an explicit override ensuring that any `> em`, `> i`, `> strong`, `> b`, or non-mechanism `> span` inside `.mes_text p:has(> button:nth-of-type(2))` retains readable typography (`font-size: 0.92rem !important; line-height: 1.45 !important; display: block !important; margin-bottom: 2px !important;`) rather than collapsing to 0px.
4. **Markdown Normalizer (`ensureBlankLineBeforeChoices`)**: Detects single newlines preceding `<choices>` (`/([^\r\n])\r?\n([ \t]*<choices\b)/i`) and expands them to `\n\n`, cleanly separating paragraphs at the Markdown source level. Invoked in `coordinateCyoaForMessage` (Happy Path) and batch chat normalizers.
5. **DOM Paragraph Splitter (`splitMixedFooterAndChoicesInDOM`)**: Inspects live DOM `.mes_text p` nodes and extracts any leading footer nodes preceding `<button>` elements into a dedicated preceding `<p>`, isolating the choice container so upstream styling applies strictly to the buttons.
6. **Chat Switch & Render Coordinators (`repairMixedFooterAndChoicesInChat`)**: Runs automatically during `runInitialLoadCoordinator` (F5 refresh), `runChatChangedCoordinator` (chat switch), and `CHARACTER_MESSAGE_RENDERED` (new assistant turns).
7. **Prompt System Rules (`fae-ruleset.js`, `pbta-ruleset.js`)**: Explicitly mandates a blank line (`\n\n`) between the two-line italicized status/location footer and the `<choices>` block across both FAE and PbtA ruleset prompts.

#### Blast Radius If Removed
* Level-up screens receive unwanted narrative buttons, prompting players to skip level advancements and corrupting character stat progression.
* Deceased characters receive survival or combat buttons on final death scenes.
* Any assistant turn where the LLM outputs a single newline before `<choices>` completely hides the two-line status/location footer, blinding the user to HP, Resolve, Supplies, Scenes, and Time.

#### Retirement Criteria
Upstream MultiHog scopes its 0px font size rule strictly to choice button wrappers without targeting parent paragraphs, or SillyTavern provides explicit turn pause metadata in `chat[idx]`.

---

### WRK-09: FAE State Tracker Party Block Stripping (Upstream mergeMemo Party Append Defect)

* **Target Surface:** Upstream MultiHog `mergeMemo` (`memo-processor.js#L444-L527`) and State Tracker Chunk Commit (`index.js#L3449-L3465`)
* **Associated Feature:** [`FEAT-01 (PbtA Cartridge Engine)`](./FEATURES.md#feat-01-pbta-ruleset-cartridge-engine)
* **Associated Mechanisms:** [`fae-state-sync.js`](./fae-state-sync.js) (`stripFaePartyBlockFromMemo`, `reconcileFaeMemoAfterTurn`), [`index.js`](./index.js) (`runSync`, `rectifyPostQuickStartState`), [`EVT-07 (CHARACTER_MESSAGE_RENDERED)`](./LISTENERS.md#evt-07-character_message_rendered-relationship--vitality-sync--pipeline-b), [`EVT-08 (SETTINGS_UPDATED)`](./LISTENERS.md#evt-08-settings_updated-ruleset--state-sync-coordinator)

#### The Upstream Defect
Upstream MultiHog's `mergeMemo` parses all `[TAG]...[/TAG]` blocks returned by LLM Game Master and State Tracker passes.
When an LLM emits a `[PARTY]` block (e.g. following a mention of allies or due to model hallucination), `mergeMemo` blindly appends the block into `settings.currentMemo`:
```javascript
memo = memo.trimEnd() + '\n\n' + fullBlock;
if (settings.debugMode) console.log(`[RPG Tracker] mergeMemo: [${tag}] APPENDED (new section)`);
```
Upstream MultiHog does **not** check whether `settings.modules.party === false` before merging or appending `[PARTY]` blocks. In Freeform Attrition Engine (FAE) campaigns, `modules.party` is explicitly disabled (`settings.modules.party: false`) in favor of the Zero-Bookkeeping Companion Model (where all allies and hirelings are tracked purely as `Companion: Name (Role)` entries under `[CHARACTER]` Positive Tags). When upstream appends an unwanted `[PARTY]` block, it reintroduces tactical D&D 5e companion bookkeeping, per-companion HP pools, and state memo bloat.

#### Companion Mitigation
1. **Memo Reconciliation Stripper (`stripFaePartyBlockFromMemo`)**: In `fae-state-sync.js`, detects and strips any `[PARTY]...[/PARTY]` block from the state memo when active ruleset is FAE.
2. **Post-Turn Safety Net (`reconcileFaeMemoAfterTurn`)**: Runs during `runSync` on `CHARACTER_MESSAGE_RENDERED` (`EVT-07`) and background State Tracker chunk commits via `SETTINGS_UPDATED` (`EVT-08`), automatically stripping any hallucinated or appended `[PARTY]` blocks and syncing `rpgSettings.currentMemo`.
3. **Quick Start Sanitization (`rectifyPostQuickStartState`)**: Ensures that any initial character creation or onboarding pass under FAE cleanses `[PARTY]` blocks from live memo and chat state partitions.

#### Blast Radius If Removed
* Upstream State Tracker passes will continually re-append `[PARTY]` blocks into `currentMemo` during FAE adventures.
* MultiHog HUD will display unwanted companion stat cards and per-companion HP pools, breaking the FAE Zero-Bookkeeping design.
* Context prompts will suffer token inflation from duplicate companion blocks.

#### Retirement Criteria
Upstream MultiHog's `mergeMemo` respects module enable toggles (e.g. `if (settings.modules && settings.modules[tag.toLowerCase()] === false) continue;`).

---

### WRK-10: Empty Character Directory Chat Listing Exception (Upstream cleanDeletedChatRecords Abort)

* **Target Surface:** Upstream MultiHog `listExistingSillyTavernChatIds` (`index.js#L625-L632`) and SillyTavern Backend `/api/characters/chats` (`st-source/src/endpoints/characters.js#L1504-L1506`)
* **Associated Feature:** Upstream Chat Deletion & Orphaned Lorebook Purge
* **Associated Mechanisms:** [`ADR-MP-01 (window.fetch Interception)`](./MONKEYPATCHES.md#adr-mp-01-synthetic-pbta-ruleset-injection-via-windowfetch), [`history-integrity-guard.js`](./history-integrity-guard.js) (`scrubDuplicateChatStateKeys`), [`level-up-scaffold.js`](./level-up-scaffold.js)

#### The Upstream Defect
When deleting an adventure chat in SillyTavern, SillyTavern emits `CHAT_DELETED`, triggering upstream MultiHog's `cleanDeletedChatRecords(chatId)`.
Before offering orphaned lorebooks for purge, upstream verifies that `chatId` no longer exists by building a complete Set of all surviving chat IDs via `listExistingSillyTavernChatIds()`.
Inside `listExistingSillyTavernChatIds()`, upstream queries `/api/characters/chats` for every character installed in SillyTavern:
```javascript
const chats = await post('/api/characters/chats', { avatar_url: character.avatar, simple: true });
if (!Array.isArray(chats)) throw new Error('Invalid character chat list');
```
However, in core SillyTavern (`st-source/src/endpoints/characters.js`), if a character has never had a chat created (or has no chats directory on disk), `/api/characters/chats` responds with `{ error: true }`. Because `{ error: true }` is an object and not an Array, upstream throws `Error: Invalid character chat list`.
This exception is caught by `onDeletedChat`'s `try/catch` (`console.warn('[RPG Tracker] Deleted chat cleanup skipped:', error)`), which immediately aborts execution.
As a result:
1. `offerOrphanedLorebookPurge` is never called.
2. The user confirmation modal (`Purge orphaned lorebooks?`) never appears.
3. The deleted chat's partition remains permanently in `rpg_tracker.chatStates` along with its orphaned campaign lorebooks.

Furthermore, if companion dossier persistence previously keyed partitions with `.jsonl` extensions (e.g. `rpg.chatStates['Campaign.jsonl']`), upstream's `orphanedLorebooksForDeletedChat` treats the duplicate key as an active secondary chat sharing the prefix, clobbering candidate detection.

#### Companion Mitigation
1. **Fetch Normalization (`pbta-companion-bridge.js` / ADR-MP-01)**: Intercepts `window.fetch` for `/api/characters/chats` immediately on module evaluation. If the backend returns `{ error: true }`, a non-200 status, or any non-array payload, Companion normalizes the response to an empty JSON array `[]` (`status: 200, Content-Type: application/json`). This satisfies upstream's `Array.isArray(chats)` guard during chat deletion and guarantees SillyTavern's core `replaceCurrentChat()` selects an existing chat rather than generating an unwanted timestamped blank chat (`Game Master - <timestamp>.jsonl`).
2. **Concierge Campaign Lorebook Registration (`concierge-runner.js`)**: When launching an adventure via Concierge, registers the partition books (`{Prefix}_NPCs`, `{Prefix}_Locations`, `{Prefix}_Quests`, `{Prefix}_Rules`, `{Prefix}_Skeleton`, `{Prefix}_Canon`) and `renamedCampaignPrefix` directly into `rpgSettings.chatStates[chatId].campaignBooks` so upstream's `offerOrphanedLorebookPurge` recognizes them as owned by the deleting chat.
3. **Orphaned Dossier Cleanup (`index.js` / EVT-13)**: Hooks `CHAT_DELETED` to check and permanently delete unshared `Campaign_{Title}` dossier lorebooks that upstream's `bookBelongsToPrefix` excludes from standard partition purges.
4. **Key Sanitization (`level-up-scaffold.js`)**: Strips `.jsonl` extensions when persisting dossiers into `chatStates`, preventing duplicate extension-laden keys from entering `rpg_tracker.chatStates`.
5. **Partition Scrubber (`scrubDuplicateChatStateKeys`)**: Automatically purges and consolidates any existing `.jsonl` duplicate keys in `rpg_tracker.chatStates` during `runChatChangedCoordinator` and startup integrity audits.

#### Blast Radius If Removed
* Any SillyTavern installation containing characters without existing chat histories will completely fail to prompt for orphaned lorebook deletion when adventures are deleted, and will generate an empty blank chat that must be deleted manually.
* Deleted adventure lorebooks, primary campaign dossiers, and state tracker partitions will leak indefinitely.

#### Retirement Criteria
Upstream MultiHog handles non-array responses gracefully (e.g. `if (!Array.isArray(chats)) continue;`).

---

### WRK-11: Cross-Adventure Router Key Leak & Global `pinnedRouterKeys` Bleed

* **Target Surface:** Upstream `narrative-hooks.js` (`rpgTrackerInterceptor`), `router.js` (`scanAssistantOutputForKeywords`), `src/state/chat-persistence.js`, and `src/features/chat/chat-state-loader.js`
* **Associated Feature:** [`FEAT-05 (Dynamic Campaign Lorebook Sync)`](./FEATURES.md#feat-05-dynamic-campaign-lorebook-sync), [`FEAT-02 (Concierge Session Zero)`](./FEATURES.md#feat-02-concierge-session-zero--living-world-dossier)
* **Associated Mechanisms:** [`router-key-isolation.js`](./router-key-isolation.js), [`EVT-04`](./LISTENERS.md#evt-04-chat_changed-coordinator--phase-2-reconciled), [`EVT-08`](./LISTENERS.md#evt-08-settings_updated-ruleset--state-sync-coordinator), [`ADR-MP-03`](./MONKEYPATCHES.md#adr-mp-03-sillytavern-pipeline-generation-interceptor-generate_interceptor--pbta-2d6-rng-injection)

#### The Upstream Defect
1. **Unscoped `activeRouterKeys` injection:** In `narrative-hooks.js`, `rpgTrackerInterceptor` injects every `BookName::uid` entry in `settings.activeRouterKeys` (excluding `_world` books) under `## ACTIVE LORE (AGENT)` without verifying that `BookName` belongs to the active adventure's `campaignBooks` or campaign prefix.
2. **Unpartitioned `pinnedRouterKeys`:** Upstream omits `pinnedRouterKeys` from `chat-persistence.js` save snapshots, `chat-state-loader.js` restores, and `resetChatState`. Meanwhile, `router.js` copies every entry in `settings.pinnedRouterKeys` into `settings.activeRouterKeys` on whichever chat is currently active. Any rule or lorebook entry pinned in one adventure leaks into every other adventure opened afterwards.

#### Companion Mitigation
1. **Per-Chat `pinnedRouterKeys` & Foreign-Key Pruning (`router-key-isolation.js`):**
   - On `CHAT_CHANGED` (`EVT-04`) and initial load, `reconcileRouterKeyIsolation` saves the departing chat's `pinnedRouterKeys` into `chatStates[previousChatId].pinnedRouterKeys`, restores the arriving chat's `pinnedRouterKeys`, and prunes any foreign campaign keys from `activeRouterKeys`, `activeWorldKeys`, `keywordActivatedKeys`, and `pinnedRouterKeys`.
   - Standalone/shared user lorebooks (books not owned by another chat and without a MultiHog campaign suffix) are preserved untouched.
2. **Pin/Unpin Sync (`EVT-08`) & Pre-Gen Guard (`ADR-MP-03`):** `runSettingsUpdatedCoordinator` mirrors pin changes to `chatStates[activeChatId].pinnedRouterKeys`, and `mhcGenerationInterceptor` runs `pruneForeignRouterKeys` before generation.
3. **Clean Concierge Launch (`adventure-chat.js`, `concierge-runner.js`):** Clears `pinnedRouterKeys` / `npcRelationshipLog` on fresh launch and prunes stale foreign keys before seeding Turn-1 relationships and `activeRouterKeys`.

#### Blast Radius If Removed
* Rules (`{OtherAdventure}_Rules`), locations, and NPC entries from previous or deleted adventures leak into `## ACTIVE LORE (AGENT)` in the LLM prompt, causing contradictory world laws or mechanics across campaigns.

#### Retirement Criteria
Upstream MultiHog partitions `pinnedRouterKeys` per chat in `chat-persistence.js` / `chat-state-loader.js` / `resetChatState` and scopes `rpgTrackerInterceptor` injections to the active chat's campaign books.



