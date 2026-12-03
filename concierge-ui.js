/**
 * concierge-ui.js — MultiHog Companion
 *
 * Controller for the PbtA Concierge Session Zero modal interface.
 * Handles chat messaging, drag-and-drop / file attachments, character card & lorebook
 * imports, live dossier updating, and campaign launching.
 */

import {
    getConciergeConnectionSettings,
    updateConciergeConnectionSettings,
    sendConciergeRequest,
    detectRepetition,
    stripThinkingContent,
} from './concierge-connection.js';
import {
    readImageAsDataUrl,
    extractDocumentContent,
    formatDocumentPromptBlock,
    formatChatTranscriptPromptBlock,
} from './concierge-files.js';
import {
    parseCharacterFile,
    formatCharacterInspirationBlock,
    normalizeCharacterCard,
    resolveCardMacros,
    stripSillyTavernMacros,
} from './concierge-card-reader.js';
import {
    fetchWorldInfoBook,
    processLorebookForConcierge,
} from './concierge-lore-reader.js';
import {
    stageCanonSource,
    unstageCanonSource,
    clearStagedCanon,
    setModeOverride,
    getModeOverride,
    getCurrentMode,
    getStagedTokenTotal,
    getStagedCanonEntries,
    buildInventoryBlock,
    shouldBrief,
    markBriefed,
    parseSuggestedStarts,
    isVectorsWorldInfoEnabled,
    retrieveCanonSlice,
    buildFocusBlock,
    parsePromoteRequests,
    resolvePromoteRequests,
    markSlicePromoted,
    getPromotedSet,
    decideMode,
    estimateTokens,
    detectCanonBucket,
    stageRawCanonSource,
    extractSourcesStructuralOutline,
    buildCanonFromFraming,
    setStagedCanonEntries,
    toggleCanonEntryDisabled,
    upsertCanonEntry,
    removeCanonEntry,
    snapshotFraming,
    computeFramingDiff,
    snapshotCanon,
    computeCanonDiff,
    snapshotAdventure,
    computeAdventureDiff,
    extractAgnosticAdventureBones,
    readStagedCanonFromBook,
} from './concierge-canon.js';
import {
    buildConciergeSystemPrompt,
    buildArchivistBriefingPrompt,
    buildConciergeBuilderContext,
    buildConciergeCriticContext,
    buildConciergeRefinerContext,
    buildConciergeTalkerContext,
    buildStage1InitialBuilderPrompt,
    buildStage1InitialTalkerPrompt,
    buildStage2CanonBuilderPrompt,
    buildStage2CanonTalkerPrompt,
    buildStage3AdventureBuilderPrompt,
    buildStage3AdventureTalkerPrompt,
    buildStage4CharacterBuilderPrompt,
    buildStage4CharacterTalkerPrompt,
} from './concierge-prompt.js';
import {
    createEmptyDossier,
    stripConciergeStateBlocks,
    parseConciergeStateBlock,
    applyDossierUpdates,
    parseDossierCritique,
    shouldRunContemplativeJudgePass,
    formatDossierForContext,
    formatChangelogForContext,
    serializeDossierToMarkdown,
    classifyBuilderReport,
    buildTalkerInstructionNotice,
    formatDiagnosticTrace as formatDiagnosticTraceParser,
    healAndNormalizeDossier,
    parseMarkdownToDossier,
    validateDraft,
    isDossierEmptyOrUntouched,
    isDefaultUntitledCampaignTitle,
    escapeHtml,
} from './concierge-parser.js';
import { launchPbtaCampaign, syncPbtaCampaignUpdates, reconstituteDossierWithAi, resolveCanonicalCampaignPrefix } from './concierge-runner.js';
import { runRulesetArchitect } from './concierge-ruleset-architect.js';
import {
    getExistingAdventureNames,
    checkAdventureNameExists,
    findNextAdventureVersionName,
} from './adventure-chat.js';
import { FAE_GENRES, resolveEffectiveFaeGenre } from './fae-ruleset.js';
import { parseFaeStateFromMemo } from './fae-state-sync.js';
import { buildNameRagSeedsForConcierge, resolveDossierNamePlaceholders, parseResolvedNameToken } from './namerag-hooks.js';
import {
    getCompanionActiveCartridge,
    getCandidateChatIds,
    isFaeActive,
    getPartitionDossier,
} from './pbta-ruleset-persistence.js';
import { openBlueprintGameSystemInWizard, generateBlueprintGameSystemViaWizard } from './game-system-bridge.js';
import { systemRegistry } from './concierge-system-registry.js';
import { conciergeStore, getSessionZeroTrack, getLivingWorldTrack } from './concierge-state-store.js';
import { renderProgressionArchitect } from './progression-architect-ui.js';
import { renderDebugInspectorDom } from './concierge-debug-inspector.js';
import { formatBlueprintNameWithBadge, renderBlueprintDeckDom } from './concierge-deck-renderer.js';
import {
    appendChatBubbleDom,
    syncImportCommitBoxDom,
    renderAttachmentTrayDom,
    updateSendButtonStateDom,
    clipRetryEcho,
    classifyTurnAbort,
    renderStartChipsDom,
    renderPromoteChipsDom,
} from './concierge-intake-ui.js';
export {
    getSessionZeroTrack,
    getLivingWorldTrack,
    formatBlueprintNameWithBadge,
    renderBlueprintDeckDom,
    appendChatBubbleDom,
    syncImportCommitBoxDom,
    renderAttachmentTrayDom,
    updateSendButtonStateDom,
    clipRetryEcho,
    classifyTurnAbort,
    renderStartChipsDom,
    renderPromoteChipsDom,
};
import './concierge-system-pbta.js';
import './concierge-system-fae.js';
import './concierge-system-dnd5e.js';
let extension_settings = globalThis.extension_settings || {};
try {
    const extModule = await import('../../../extensions.js');
    if (extModule?.extension_settings) extension_settings = extModule.extension_settings;
} catch (_) {}

/**
 * Returns the scoped localStorage draft key for the given ruleset.
 * Format: mhc_concierge_draft_{ruleset}
 * @param {string} [ruleset='pbta']
 * @returns {string}
 */
export function getDraftStorageKey(ruleset = 'pbta') {
    return systemRegistry.get(ruleset)?.getDraftStorageKey() || `mhc_concierge_draft_${ruleset === 'fae' ? 'fae' : 'pbta'}`;
}

let modalInitialized = false;
let activeDossier = createEmptyDossier();
let loadedCampaignOriginChatId = null;
let loadedCampaignOriginTitle = null;
let chatHistory = [];
let changelog = [];
let pendingAttachments = [];
let pendingPromotions = []; // Canon entry names the Concierge asked to pull in next turn
let isGenerating = false;
/** Active Builder/Judge/Talker turn: { controller, cancelled } — lets Stop/reset cancel and invalidate stale work. */
let activeTurn = null;
/** Max prior chat messages sent to each LLM pass (blueprint carries long-term state). */
const MAX_PASS_HISTORY = 24;
/** Ruleset-agnostic calibration dials preserved across ruleset switches & auto-passes. */
const AGNOSTIC_CONFIG_KEYS = ['playstyle', 'partyMode', 'cyoaEmojis', 'simulationDepth', 'relationships', 'artStyle', 'actionTempo', 'randomEvents'];
/** Tracks calibration dials explicitly clicked by the player in the current draft. */
const userTouchedDials = new Set();
let activeImports = [];
let isImportCommitPending = false;
let importStatusText = '';
let importAbortController = null;
export function getImportCommitPending() { return isImportCommitPending; }
export function setImportCommitPending(val) { isImportCommitPending = Boolean(val); }
let activeNameRagSeeds = '';
let activeNameRagKey = '';

let currentNavMode = 'new-adventure';
let lastActiveConciergeMode = 'new-adventure';
let currentAdventureStep = 'initial';
let activeCanonFilter = 'all';
export function getActiveCanonFilter() { return activeCanonFilter; }
export function setActiveCanonFilter(filter) { activeCanonFilter = filter || 'all'; }
let unlockedSteps = { initial: true, canon: false, adventure: false, character: false };
let stageChatHistories = { initial: [], canon: [], adventure: [], character: [] };
let lastSyncedSnapshots = { framing: null, canon: null, adventure: null };
let attachedSources = [];

// ── Two-Track Architecture: Session Zero Sandbox vs Active Living World ──
const sessionZeroTrack = conciergeStore.sessionZeroTrack;
const livingWorldTrack = conciergeStore.livingWorldTrack;

function snapshotCurrentToSessionZeroTrack() {
    conciergeStore.snapshotToSessionZero({
        dossier: activeDossier,
        chatHistory,
        changelog,
        currentAdventureStep,
        unlockedSteps,
        stageChatHistories,
        lastSyncedSnapshots,
        attachedSources,
        pendingAttachments,
        activeImports,
    }, getStagedCanonEntries());
}

function restoreSessionZeroTrack() {
    const restored = conciergeStore.restoreFromSessionZero();
    activeDossier = restored.dossier;
    chatHistory = restored.chatHistory;
    changelog = restored.changelog;
    currentAdventureStep = restored.currentAdventureStep;
    unlockedSteps = restored.unlockedSteps;
    stageChatHistories = restored.stageChatHistories;
    lastSyncedSnapshots = restored.lastSyncedSnapshots;
    attachedSources = restored.attachedSources;
    setStagedCanonEntries(restored.stagedCanonEntries);
    pendingAttachments = restored.pendingAttachments;
    activeImports = restored.activeImports;
}

export function getConciergeStageState() {
    return {
        currentNavMode,
        currentAdventureStep,
        unlockedSteps: { ...unlockedSteps },
        rulesetConfirmed: Boolean(activeDossier?.meta?.rulesetConfirmed),
        lastActiveConciergeMode,
    };
}

export function getActiveConciergeDossier() {
    return activeDossier;
}

function startImportProgress(label) {
    if (!label) return;
    activeImports.push(label);
    renderAttachmentTray();
}

function stopImportProgress(label) {
    if (!label) return;
    const idx = activeImports.indexOf(label);
    if (idx >= 0) activeImports.splice(idx, 1);
    renderAttachmentTray();
}

/**
 * Ensure the modal HTML template is loaded and mounted in the document.
 */
async function ensureModalMounted() {
    if (document.getElementById('mhc_concierge_modal')) return;

    try {
        const res = await fetch('scripts/extensions/third-party/MultiHogCompanion/concierge-modal.html');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        const container = document.createElement('div');
        container.innerHTML = html;
        document.body.appendChild(container.firstElementChild);
    } catch (err) {
        console.error('[PbtA Concierge] Could not load modal HTML template:', err);
    }
}

/**
 * Save current session draft to localStorage.
 * Only saves if there is active progress (chat messages or modified blueprint).
 * Untouched sessions do not pollute storage.
 */
function saveDraft() {
    // Only save when in Session Zero track! Never save Living World to Session Zero draft storage!
    if (currentNavMode !== 'new-adventure') return;
    try {
        const ruleset = systemRegistry.detectRuleset(activeDossier);
        const adapter = systemRegistry.get(ruleset);
        const key = adapter.getDraftStorageKey();
        const hasChat = Array.isArray(chatHistory) && chatHistory.length > 0;
        const isUntouched = !hasChat && isDossierEmptyOrUntouched(activeDossier);
        if (isUntouched) {
            localStorage.removeItem(key);
            return;
        }
        const payload = {
            dossier: activeDossier,
            chatHistory,
            changelog,
            originChatId: null,
            originCampaignTitle: null,
            timestamp: Date.now(),
            currentNavMode: 'new-adventure',
            currentAdventureStep,
            unlockedSteps,
            stageChatHistories,
            stagedCanonEntries: getStagedCanonEntries(),
            lastSyncedSnapshots,
            attachedSources,
        };
        localStorage.setItem(key, JSON.stringify(payload));
    } catch (_) {}
}

/**
 * Load and strictly validate draft from localStorage.
 * Returns { draft } if valid, { corrupted: true } if invalid/partial, or null if empty.
 * @param {string|null} [targetRuleset=null]
 */
export function loadValidatedDraft(targetRuleset = null) {
    const ruleset = targetRuleset
        || (currentNavMode === 'new-adventure' ? systemRegistry.detectRuleset(activeDossier) : null)
        || systemRegistry.detectRuleset(sessionZeroTrack.dossier)
        || (isFaeActive() ? 'fae' : 'pbta');
    const adapter = systemRegistry.get(ruleset);
    const key = adapter.getDraftStorageKey();
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        let parsed = null;
        try {
            parsed = JSON.parse(raw);
        } catch (parseErr) {
            console.warn(`[${adapter.label} Concierge] Corrupted JSON in draft storage; purging:`, parseErr);
            localStorage.removeItem(key);
            return { corrupted: true };
        }
        const validated = validateDraft(parsed);
        if (!validated) {
            console.warn(`[${adapter.label} Concierge] Incomplete draft detected; purging for clean start.`);
            localStorage.removeItem(key);
            return { corrupted: true };
        }
        return { draft: validated };
    } catch (err) {
        console.warn(`[${adapter.label} Concierge] Unexpected error reading draft; purging:`, err);
        try {
            localStorage.removeItem(key);
        } catch (_) {}
        return { corrupted: true };
    }
}

/**
 * Displays an in-modal confirmation overlay inside #mhc_concierge_modal instead of native window.confirm()
 * (which is silently auto-cancelled when browser automation/CDP sessions or popup blockers are active).
 * Dynamically mounts the overlay if cached HTML did not include it.
 *
 * @param {object} opts
 * @param {string} [opts.icon='↺']
 * @param {string} [opts.title='Confirm Action']
 * @param {string} opts.message
 * @param {string} [opts.confirmLabel='Confirm']
 * @param {string} [opts.confirmColor='#dc2626']
 * @returns {Promise<boolean>}
 */
function showConciergeConfirm({
    icon = '↺',
    title = 'Confirm Action',
    message = 'Are you sure?',
    confirmLabel = 'Confirm',
    confirmColor = '#dc2626',
} = {}) {
    if (typeof document === 'undefined' || globalThis.__MHC_TEST_AUTO_CONFIRM__ !== undefined) {
        return Promise.resolve(globalThis.__MHC_TEST_AUTO_CONFIRM__ !== false);
    }
    const modalRoot = document.getElementById('mhc_concierge_modal');
    if (!modalRoot) {
        return Promise.resolve(true);
    }

    let overlay = document.getElementById('mhc_confirm_overlay');
    if (!overlay) {
        const cardContainer = modalRoot.querySelector('.mhc-concierge-window') || modalRoot;
        const wrapper = document.createElement('div');
        wrapper.innerHTML = `
            <div id="mhc_confirm_overlay" class="mhc-launch-overlay" style="display: none; z-index: 110;">
                <div class="mhc-launch-card" style="width: 440px; max-width: 92%; text-align: left;">
                    <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px;">
                        <span id="mhc_confirm_icon" style="font-size: 1.4em;"></span>
                        <h3 id="mhc_confirm_title" style="margin: 0; font-size: 1.15em; color: #f87171;"></h3>
                    </div>
                    <p id="mhc_confirm_message" style="font-size: 0.9em; line-height: 1.45; opacity: 0.9; margin: 0 0 18px 0; white-space: pre-line;"></p>
                    <div style="display: flex; justify-content: flex-end; gap: 10px;">
                        <button type="button" id="mhc_confirm_cancel_btn" class="menu_button" style="padding: 6px 14px; font-size: 0.88em;">Cancel</button>
                        <button type="button" id="mhc_confirm_ok_btn" class="menu_button" style="background: #dc2626; border: 1px solid #ef4444; color: white; font-weight: bold; padding: 6px 16px; font-size: 0.88em;"></button>
                    </div>
                </div>
            </div>
        `;
        cardContainer.appendChild(wrapper.firstElementChild);
        overlay = document.getElementById('mhc_confirm_overlay');
    }

    $('#mhc_confirm_icon').text(icon);
    $('#mhc_confirm_title').text(title);
    $('#mhc_confirm_message').text(message);
    $('#mhc_confirm_ok_btn').text(confirmLabel).css({
        background: confirmColor,
        borderColor: confirmColor,
    });

    return new Promise(resolve => {
        const cleanup = (result) => {
            $('#mhc_confirm_ok_btn').off('click.mhcConfirm');
            $('#mhc_confirm_cancel_btn').off('click.mhcConfirm');
            $('#mhc_confirm_overlay').fadeOut(120);
            resolve(result);
        };
        $('#mhc_confirm_ok_btn').off('click.mhcConfirm').on('click.mhcConfirm', () => cleanup(true));
        $('#mhc_confirm_cancel_btn').off('click.mhcConfirm').on('click.mhcConfirm', () => cleanup(false));
        $('#mhc_confirm_overlay').fadeIn(120);
    });
}

/**
 * Completely resets in-memory Session Zero state, blueprint, and UI.
 * Cleans out any saved draft from localStorage.
 */
export function resetConciergeState({ showGreeting = true, ruleset = null, genreKey = null } = {}) {
    const effectiveRuleset = ruleset || (isFaeActive() ? 'fae' : 'pbta');
    const adapter = systemRegistry.get(effectiveRuleset);
    try {
        for (const ad of systemRegistry.list()) {
            localStorage.removeItem(ad.getDraftStorageKey());
        }
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.removeItem('mhc_session_zero_draft');
            sessionStorage.removeItem('mhc_last_concierge_desk');
        }
    } catch (_) {}

    activeDossier = createEmptyDossier(adapter.id, genreKey);
    userTouchedDials.clear();
    loadedCampaignOriginChatId = null;
    loadedCampaignOriginTitle = null;
    chatHistory = [];
    changelog = [];
    pendingAttachments = [];
    clearStagedCanon();
    pendingPromotions = [];
    isImportCommitPending = false;
    importStatusText = '';
    currentNavMode = 'new-adventure';
    currentAdventureStep = 'initial';
    activeCanonFilter = 'all';
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.removeItem('mhc_last_concierge_desk');
        }
    } catch (_) {}
    unlockedSteps = { initial: true, canon: false, adventure: false, character: false };
    stageChatHistories = { initial: [], canon: [], adventure: [], character: [] };
    lastSyncedSnapshots = { framing: null, canon: null, adventure: null };
    attachedSources = [];
    if (importAbortController) {
        try { importAbortController.abort(); } catch (_) {}
        importAbortController = null;
    }
    if (activeTurn) {
        activeTurn.cancelled = true;
        try { activeTurn.controller.abort(); } catch (_) {}
        activeTurn = null;
    }
    isGenerating = false;
    const stopBtnEl = typeof document !== 'undefined' ? document.getElementById?.('mhc_stop_btn') : null;
    if (stopBtnEl) stopBtnEl.style.display = 'none';
    activeNameRagSeeds = '';
    activeNameRagKey = '';
    window._mhcLastBuilderTransaction = null;
    window._lastConciergeBuilderDiagnostic = null;

    renderDebugInspectorView(null);
    $('#mhc_chat_messages').empty();
    $('#mhc_chat_input').val('');
    $('#mhc_sync_active_campaign_btn').hide();
    $('#mhc_confirm_overlay').hide();
    renderAttachmentTray();
    updateBlueprintDeck();
    setConciergeTab('cards');

    if (showGreeting) {
        const greeting = "Welcome to Session Zero! I'm your Concierge. Tell me what kind of game or adventure you'd like to play, or drop in a screenshot, character art, or lore document to inspire our world. What genre or vibe are you aiming for?";
        appendChatBubble('assistant', greeting);
        chatHistory.push({ role: 'assistant', content: greeting });
        stageChatHistories.initial = [...chatHistory];
    }
    evaluateStepUnlocks();
    snapshotCurrentToSessionZeroTrack();
}

/**
 * Switches the active ruleset mode (e.g. between 'pbta' and 'fae').
 *
 * @param {string} newRuleset 'pbta' or 'fae'
 * @param {string|null} [newGenreKey]
 */
export function switchRulesetMode(newRuleset = 'pbta', newGenreKey = null) {
    if (activeDossier?.meta?.ruleset === newRuleset && !newGenreKey) {
        return;
    }

    const isUntouched = (!Array.isArray(chatHistory) || chatHistory.length === 0) && isDossierEmptyOrUntouched(activeDossier);
    if (isUntouched) {
        resetConciergeState({ showGreeting: true, ruleset: newRuleset, genreKey: newGenreKey });
        return;
    }

    const adapter = systemRegistry.get(newRuleset);
    const defaultGenre = newGenreKey || adapter.getDefaultGenre();
    activeDossier = createEmptyDossier(newRuleset, newGenreKey);
    chatHistory = [];
    $('#mhc_chat_messages').empty();
    changelog.push(`Switched ruleset mode to ${adapter.label} (${activeDossier.meta?.systemKey || defaultGenre})`);
    updateBlueprintDeck();
    saveDraft();
    const modeLabel = `${adapter.label} (${adapter.diceEngine})`;
    appendChatBubble(
        'assistant',
        `Switched Session Zero mode to **${modeLabel}** (${activeDossier.meta?.systemLabel || defaultGenre}). What kind of adventure or setting would you like to build?`
    );
}

/**
 * Re-renders the message stream DOM from current chatHistory array.
 */
function renderChatHistoryFromState() {
    $('#mhc_chat_messages').empty();
    if (!Array.isArray(chatHistory)) return;
    chatHistory.forEach(msg => {
        const displayStr = msg.displayContent || (typeof msg.content === 'string' ? msg.content : '');
        if (displayStr) {
            const isAssistant = msg.role === 'assistant';
            const text = isAssistant ? stripConciergeStateBlocks(displayStr) : displayStr;
            appendChatBubble(msg.role, text, msg.imageSrc || null);
        } else if (Array.isArray(msg.content)) {
            let text = '';
            let imgSrc = null;
            msg.content.forEach(p => {
                if (p.type === 'text') text += p.text;
                if (p.type === 'image_url') imgSrc = p.image_url?.url;
            });
            appendChatBubble(msg.role, text, imgSrc || msg.imageSrc || null);
        }
    });
}

/**
 * Evaluates step unlocking conditions across the 4-step progressive pipeline:
 * 1. Initial ➔ 2. Canon ➔ 3. Adventure ➔ 4. Character
 */
export function evaluateStepUnlocks() {
    unlockedSteps.initial = true;

    // Step 2 (Canon) unlocks if already unlocked OR framingComplete OR has premise and (not big bucket or has lens)
    if (!unlockedSteps.canon) {
        const framingDone = Boolean(activeDossier?.meta?.framingComplete);
        const hasPremise = Boolean(activeDossier?.meta?.premise?.trim());
        const bucket = detectCanonBucket(getStagedTokenTotal());
        const hasLens = Boolean(activeDossier?.meta?.focalLens?.trim());
        if (framingDone || (hasPremise && (bucket !== 'big' || hasLens))) {
            unlockedSteps.canon = true;
        }
    }

    // Step 3 (Adventure) unlocks only after Step 2 (Canon) is unlocked AND staged Canon entries or worldRules axioms exist
    if (!unlockedSteps.adventure && unlockedSteps.canon) {
        const hasCanon = getStagedCanonEntries().length > 0;
        const hasAxioms = Array.isArray(activeDossier?.worldRules?.axioms) && activeDossier.worldRules.axioms.length > 0;
        if (hasCanon || hasAxioms) {
            unlockedSteps.adventure = true;
        }
    }

    // Step 4 (Character) unlocks if already unlocked OR (ruleset confirmed AND Episode 1 content exists)
    if (!unlockedSteps.character) {
        const rulesetConfirmed = Boolean(activeDossier?.meta?.rulesetConfirmed);
        const kick = activeDossier?.theKick || {};
        const hasEpisode1Content = Boolean(
            kick.crisis ||
            kick.startingLocation ||
            activeDossier?.maps?.length ||
            activeDossier?.monsters?.length ||
            activeDossier?.npcs?.length
        );
        if (rulesetConfirmed && hasEpisode1Content) {
            unlockedSteps.character = true;
        }
    }

    // Stepper DOM buttons & arrows visibility
    const canonArrow = $('#mhc_step_arrow_canon');
    if (typeof canonArrow.show === 'function' && typeof canonArrow.hide === 'function') {
        if (unlockedSteps.canon) canonArrow.show(); else canonArrow.hide();
    }
    const canonBtn = $('#mhc_step_btn_canon');
    if (typeof canonBtn.show === 'function' && typeof canonBtn.hide === 'function') {
        if (unlockedSteps.canon) canonBtn.show(); else canonBtn.hide();
    }

    const advArrow = $('#mhc_step_arrow_adventure');
    if (typeof advArrow.show === 'function' && typeof advArrow.hide === 'function') {
        if (unlockedSteps.adventure) advArrow.show(); else advArrow.hide();
    }
    const advBtn = $('#mhc_step_btn_adventure');
    if (typeof advBtn.show === 'function' && typeof advBtn.hide === 'function') {
        if (unlockedSteps.adventure) advBtn.show(); else advBtn.hide();
    }

    const charArrow = $('#mhc_step_arrow_character');
    if (typeof charArrow.show === 'function' && typeof charArrow.hide === 'function') {
        if (unlockedSteps.character) charArrow.show(); else charArrow.hide();
    }
    const charBtn = $('#mhc_step_btn_character');
    if (typeof charBtn.show === 'function' && typeof charBtn.hide === 'function') {
        if (unlockedSteps.character) charBtn.show(); else charBtn.hide();
    }

    const stepperBtns = $('#mhc_new_adventure_stepper .mhc-step-btn');
    if (typeof stepperBtns.removeClass === 'function') {
        stepperBtns.removeClass('active');
    }
    const curBtn = $(`#mhc_step_btn_${currentAdventureStep}`);
    if (typeof curBtn.addClass === 'function') {
        curBtn.addClass('active');
    }

    // Launch button state (CONC-016: require unlockedSteps.character AND named protagonist in new-adventure mode)
    const launchBtn = $('#mhc_launch_campaign_btn');
    const hasNamedProtagonist = Boolean(activeDossier?.protagonist?.name?.trim());
    const isReady = !isGenerating && (currentNavMode !== 'new-adventure' || (unlockedSteps.character && hasNamedProtagonist));
    if (typeof launchBtn.prop === 'function') {
        launchBtn.prop('disabled', !isReady);
    }
    if (typeof launchBtn.attr === 'function') {
        launchBtn.attr('title', isReady ? 'Finalize & Launch Campaign' : 'Complete Step 4 (Character) with a named protagonist to launch.');
    }
    if (typeof launchBtn.css === 'function') {
        launchBtn.css({ opacity: isReady ? '1' : '0.5', 'pointer-events': isReady ? 'auto' : 'none' });
    }
}

/**
 * Synchronizes global modal busy state across stepper navigation, action buttons, and Send control.
 * Disables controls immediately before awaiting inference and restores them cleanly on settle.
 * @param {boolean} busy
 */
function setConciergeBusyState(busy) {
    isGenerating = Boolean(busy);
    const lockSelectors = [
        '#mhc_new_adventure_stepper .mhc-step-btn',
        '#mhc_header_system_badge',
        '#mhc_pick_st_char_btn',
        '#mhc_pick_st_lore_btn',
        '#mhc_deck_tune_ruleset_btn',
        '.mhc-ruleset-card',
        '.mhc-ruleset-btn',
        '.mhc-dial-pill',
        '.mhc-deck-remove-item-btn',
        '.mhc-deck-move-party-btn',
        '.mhc-source-remove-btn',
        '#mhc_sync_active_campaign_btn',
        '#mhc_reopen_in_concierge_btn',
        '#mhc_fork_campaign_btn',
        '#mhc_reset_session_btn',
        '#mhc_reopen_last_finalized_btn',
        '#mhc_send_starter_msg_checkbox',
    ];
    for (const sel of lockSelectors) {
        const el = $(sel);
        if (typeof el.prop === 'function') el.prop('disabled', isGenerating);
        if (typeof el.attr === 'function') el.attr('aria-busy', isGenerating ? 'true' : 'false');
        if (typeof el.css === 'function') {
            el.css({
                opacity: isGenerating ? '0.55' : '',
                'pointer-events': isGenerating ? 'none' : '',
            });
        }
    }
    const launchBtn = $('#mhc_launch_campaign_btn');
    if (isGenerating) {
        if (typeof launchBtn.prop === 'function') launchBtn.prop('disabled', true);
        if (typeof launchBtn.attr === 'function') launchBtn.attr('aria-busy', 'true');
        if (typeof launchBtn.css === 'function') launchBtn.css({ opacity: '0.5', 'pointer-events': 'none' });
    } else {
        if (typeof launchBtn.attr === 'function') launchBtn.attr('aria-busy', 'false');
        evaluateStepUnlocks();
    }
    updateSendButtonState();
}

/**
 * Applies parsed Stage 2 Canon mutations to the staged Canon store.
 * @param {Array<object>} [canonMutations=[]]
 */
function applyCanonMutationsToStore(canonMutations = []) {
    for (const m of canonMutations) {
        if (m.action === 'upsert' && m.entry) upsertCanonEntry(m.entry);
        else if (m.action === 'disable') toggleCanonEntryDisabled(m.target, true);
        else if (m.action === 'enable') toggleCanonEntryDisabled(m.target, false);
        else if (m.action === 'remove') removeCanonEntry(m.target);
    }
}

/**
 * Refreshes activeDossier.meta.stageNotes.canon with active factions and latest Canon summary.
 * @param {object} dossier
 * @param {string} [canonSummary='']
 */
function refreshCanonStageNote(dossier, canonSummary = '') {
    if (!dossier) return;
    dossier.meta = dossier.meta || {};
    dossier.meta.stageNotes = dossier.meta.stageNotes || { framing: '', canon: '', adventure: '' };
    const activeFactions = getStagedCanonEntries().filter(e => e.kind === 'FACTION' && !e.disabled).map(e => e.name);
    const parts = [];
    if (activeFactions.length) {
        parts.push(`Key active factions in play: ${activeFactions.join(', ')}.`);
    }
    if (canonSummary) {
        parts.push(`Canon updates: ${canonSummary}`);
    }
    if (parts.length) {
        dossier.meta.stageNotes.canon = parts.join(' ');
    }
}

/**
 * Refreshes activeDossier.meta.stageNotes.adventure from current starting location and crisis.
 * @param {object} dossier
 */
function refreshAdventureStageNote(dossier) {
    if (!dossier?.theKick?.crisis) return;
    dossier.meta = dossier.meta || {};
    dossier.meta.stageNotes = dossier.meta.stageNotes || { framing: '', canon: '', adventure: '' };
    const loc = dossier.theKick.startingLocation ? ` in ${dossier.theKick.startingLocation}` : '';
    dossier.meta.stageNotes.adventure = `Opening crisis${loc}: ${dossier.theKick.crisis}`;
}

/**
 * Runs a single Stage Builder + Talker harmonization pass.
 */
async function runStageHarmonizationPass(stage, { upstreamDiff = '', agnosticBones = null } = {}) {
    setConciergeBusyState(true);
    const stream = document.getElementById('mhc_chat_messages');
    const typingBubble = document.createElement('div');
    typingBubble.className = 'mhc-bubble mhc-bubble-assistant';
    typingBubble.id = 'mhc_typing_indicator';
    const harmLabel = stage === 'character'
        ? '🔄 Harmonizing Protagonist with upstream updates...'
        : stage === 'adventure'
            ? '🔄 Harmonizing Episode 1 Adventure with updated Canon...'
            : '🔄 Harmonizing Series Bible Canon...';
    typingBubble.innerHTML = `<i class="mhc-stage">${harmLabel}</i>`;
    if (stream) {
        stream.appendChild(typingBubble);
        stream.scrollTop = stream.scrollHeight;
    }

    try {
        let builderSys = '';
        const stagedCanon = getStagedCanonEntries();

        if (stage === 'canon') {
            builderSys = buildStage2CanonBuilderPrompt(activeDossier, stagedCanon, upstreamDiff);
        } else if (stage === 'adventure') {
            builderSys = buildStage3AdventureBuilderPrompt(activeDossier, stagedCanon, { upstreamDiff, agnosticBones });
        } else if (stage === 'character') {
            builderSys = buildStage4CharacterBuilderPrompt(activeDossier, stagedCanon, { upstreamDiff });
        }

        const builderUserContent = upstreamDiff
            ? `[UPSTREAM_DIFF]:\n${upstreamDiff}\nPlease harmonize this stage with upstream updates.`
            : 'Please harmonize this stage with upstream updates.';
        const builderMsgs = [
            { role: 'system', name: 'System', content: builderSys },
            { role: 'user', name: 'Player', content: builderUserContent },
        ];
        let builderRaw = await sendConciergeRequest(builderMsgs);
        let harmonizationResolutions = [];
        if (extension_settings?.multihog_companion?.enableNameRag !== false) {
            try {
                const resolved = await resolveDossierNamePlaceholders(builderRaw, activeDossier, { returnDetails: true, canonEntries: stagedCanon });
                builderRaw = resolved.text;
                harmonizationResolutions = resolved.resolutions || [];
            } catch (resErr) {
                console.warn('[MultiHog Companion] Placeholder name resolution error in harmonization:', resErr);
            }
        }
        const builderReport = applyDossierUpdates(builderRaw, activeDossier, { stageScope: stage, preserveConfig: true });

        if (stage === 'canon' && builderReport?.canonMutations?.length > 0) {
            applyCanonMutationsToStore(builderReport.canonMutations);
            builderReport.hasMutations = true;
        }

        if (builderReport.hasMutations) {
            activeDossier = builderReport.updatedDossier;
            if (stage === 'canon') {
                refreshCanonStageNote(activeDossier, builderReport.builderSummary || '');
            } else if (stage === 'adventure') {
                refreshAdventureStageNote(activeDossier);
            }
        }

        if (builderReport.designGameSystem) {
            typingBubble.innerHTML = '<i class="mhc-stage">🧙 MultiHog Game System Wizard is designing the custom HUD tracker...</i>';
            await runDelegatedGameSystemDesign(builderReport.designGameSystem, sendConciergeRequest);
        }

        const harmDiagnostic = {
            timestamp: new Date().toISOString(),
            mode: 'harmonization',
            stage,
            userPrompt: builderUserContent,
            rawResponse: builderRaw,
            nameRagResolutions: harmonizationResolutions,
            errors: builderReport.errors,
            hasMutations: builderReport.hasMutations,
            isNoop: builderReport.isNoop,
            builderSummary: builderReport.builderSummary,
            activeDossierSnapshot: JSON.parse(JSON.stringify(activeDossier)),
        };
        window._mhcLastBuilderTransaction = harmDiagnostic;
        window._lastConciergeBuilderDiagnostic = harmDiagnostic;

        // Build Talker system prompt AFTER activeDossier updates so it sees NameRAG-resolved names & state.
        const latestCanon = getStagedCanonEntries();
        let talkerSys = '';
        if (stage === 'canon') {
            talkerSys = buildStage2CanonTalkerPrompt(activeDossier, latestCanon, upstreamDiff);
        } else if (stage === 'adventure') {
            talkerSys = buildStage3AdventureTalkerPrompt(activeDossier, latestCanon, { upstreamDiff, agnosticBones });
        } else if (stage === 'character') {
            talkerSys = buildStage4CharacterTalkerPrompt(activeDossier, latestCanon, { upstreamDiff });
        }

        const harmChanges = builderReport.changes || [];
        const talkerNotice = (harmonizationResolutions.length || harmChanges.length)
            ? `\n${buildTalkerInstructionNotice('MUTATED', builderReport.builderSummary || 'Stage harmonized', [], harmonizationResolutions, harmChanges)}`
            : '';
        const talkerMsgs = [
            { role: 'system', name: 'System', content: talkerSys },
            { role: 'user', name: 'Player', content: `What updates were made?${talkerNotice}` },
        ];
        const talkerRaw = await sendConciergeRequest(talkerMsgs);
        const cleanTalker = stripConciergeStateBlocks(stripThinkingContent(talkerRaw || '')).trim() || 'Stage harmonized with upstream updates.';

        typingBubble.remove();
        $('#mhc_chat_messages').empty();
        appendChatBubble('assistant', cleanTalker);
        chatHistory = [{ role: 'assistant', content: cleanTalker }];
        stageChatHistories[stage] = [...chatHistory];
        evaluateStepUnlocks();
        updateBlueprintDeck();
        saveDraft();
    } finally {
        typingBubble.remove();
        setConciergeBusyState(false);
    }
}

/**
 * Applies a Ruleset Architect result to activeDossier.meta cleanly.
 * @param {{ systemKey: string, systemLabel: string, customGenreSpec: object|null, summary: string }} result
 */
function applyRulesetArchitectResult(result) {
    if (!result || !activeDossier?.meta) return;
    activeDossier.meta.systemKey = result.systemKey;
    activeDossier.meta.systemLabel = result.systemLabel;
    activeDossier.meta.customGenreSpec = result.customGenreSpec || null;
    activeDossier.meta.genreEstablished = true;
    if (activeDossier.meta.ruleset === 'fae' && activeDossier.protagonist) {
        const effectiveGenre = resolveEffectiveFaeGenre(result.systemKey, {
            customGenreSpec: result.customGenreSpec,
            systemLabel: result.systemLabel,
        });
        const nextPools = {};
        for (const [k, p] of Object.entries(effectiveGenre.pools || {})) {
            nextPools[k] = {
                ...p,
                key: p.key || k,
                passive_drain: p.passive_drain ? { ...p.passive_drain } : null,
            };
        }
        if (Object.keys(nextPools).length > 0) {
            activeDossier.protagonist.pools = nextPools;
            activeDossier.pools = nextPools;
        }
    }
    changelog.push(`Ruleset Architect: ${result.summary || result.systemLabel}`);
}

/**
 * Delegates a [DESIGN_GAME_SYSTEM: <concept>] directive to MultiHog's native
 * Game System Wizard prompt & parser, updating activeDossier.worldRules.customModule.
 * @param {string} concept
 * @param {Function} sendFn
 * @returns {Promise<object|null>}
 */
async function runDelegatedGameSystemDesign(concept, sendFn) {
    if (!concept || typeof sendFn !== 'function') return null;
    try {
        const res = await generateBlueprintGameSystemViaWizard({
            concept,
            dossier: activeDossier,
            send: sendFn,
        });
        if (res?.customModule) {
            activeDossier.worldRules = activeDossier.worldRules || { axioms: [], customModule: null };
            activeDossier.worldRules.customModule = res.customModule;
            changelog.push(`Game System Wizard built [${res.customModule.tag}] "${res.customModule.label}"`);
            updateBlueprintDeck();
            saveDraft();
            return res;
        }
    } catch (err) {
        console.warn('[MultiHog Companion] Game System Wizard delegation failed:', err);
        toastr?.warning?.(`Game System Wizard could not build "${concept}": ${err.message || err}`);
    }
    return null;
}

/**
 * Runs an autonomous stage Builder + Talker pass to generate stage contents.
 */
async function runStageAutoPass(stage, promptText, { agnosticBones = null, upstreamDiff = '' } = {}) {
    setConciergeBusyState(true);
    const stream = document.getElementById('mhc_chat_messages');
    const typingBubble = document.createElement('div');
    typingBubble.className = 'mhc-bubble mhc-bubble-assistant';
    typingBubble.id = 'mhc_typing_indicator';
    const autoStageLabel = stage === 'character'
        ? '🎩 The Concierge is forging your Protagonist...'
        : '🎩 The Concierge is constructing Episode 1 Adventure...';
    typingBubble.innerHTML = `<i class="mhc-stage">${autoStageLabel}</i>`;
    if (stream) {
        stream.appendChild(typingBubble);
        stream.scrollTop = stream.scrollHeight;
    }

    try {
        const stagedCanon = getStagedCanonEntries();
        let builderSys = '';

        if (stage === 'adventure') {
            builderSys = buildStage3AdventureBuilderPrompt(activeDossier, stagedCanon, { upstreamDiff, agnosticBones });
        } else if (stage === 'character') {
            builderSys = buildStage4CharacterBuilderPrompt(activeDossier, stagedCanon, { upstreamDiff });
        }

        const builderMsgs = [
            { role: 'system', name: 'System', content: builderSys },
            { role: 'user', name: 'Player', content: promptText },
        ];
        const builderRaw = await sendConciergeRequest(builderMsgs);
        let processedBuilderRaw = builderRaw;
        let autoPassResolutions = [];
        if (extension_settings?.multihog_companion?.enableNameRag !== false) {
            try {
                const resolved = await resolveDossierNamePlaceholders(builderRaw, activeDossier, { returnDetails: true, canonEntries: stagedCanon });
                processedBuilderRaw = resolved.text;
                autoPassResolutions = resolved.resolutions || [];
            } catch (resErr) {
                console.warn('[MultiHog Companion] Placeholder name resolution error in auto-pass:', resErr);
            }
        }
        const report = applyDossierUpdates(processedBuilderRaw, activeDossier, { stageScope: stage, preserveConfigKeys: AGNOSTIC_CONFIG_KEYS });
        if (report.hasMutations) {
            activeDossier = report.updatedDossier;
        }
        let wizardDesignResult = null;
        if (report.designGameSystem) {
            typingBubble.innerHTML = '<i class="mhc-stage">🧙 MultiHog Game System Wizard is designing the custom HUD tracker...</i>';
            wizardDesignResult = await runDelegatedGameSystemDesign(report.designGameSystem, sendConciergeRequest);
        }

        const autoPassDiagnostic = {
            timestamp: new Date().toISOString(),
            mode: 'auto-pass',
            stage,
            userPrompt: promptText,
            rawResponse: processedBuilderRaw,
            nameRagResolutions: autoPassResolutions,
            errors: report.errors,
            hasMutations: report.hasMutations,
            isNoop: report.isNoop,
            builderSummary: report.builderSummary,
            activeDossierSnapshot: JSON.parse(JSON.stringify(activeDossier)),
        };
        window._mhcLastBuilderTransaction = autoPassDiagnostic;
        window._lastConciergeBuilderDiagnostic = autoPassDiagnostic;

        // Build Talker system prompt AFTER activeDossier updates so it sees NameRAG-resolved names & state.
        let talkerSys = '';
        if (stage === 'adventure') {
            talkerSys = buildStage3AdventureTalkerPrompt(activeDossier, stagedCanon, { upstreamDiff, agnosticBones });
        } else if (stage === 'character') {
            talkerSys = buildStage4CharacterTalkerPrompt(activeDossier, stagedCanon, { upstreamDiff });
        }

        const autoChanges = report.changes || [];
        const talkerMsgs = [
            { role: 'system', name: 'System', content: talkerSys },
            { role: 'user', name: 'Player', content: promptText },
            ...((autoPassResolutions.length || autoChanges.length)
                ? [{ role: 'system', name: 'System', content: buildTalkerInstructionNotice('MUTATED', report.builderSummary || 'Stage constructed', [], autoPassResolutions, autoChanges) }]
                : []),
        ];
        const talkerRaw = await sendConciergeRequest(talkerMsgs);
        const fallbackMsg = stage === 'character' ? 'Protagonist sheet constructed.' : 'Episode 1 Adventure constructed.';
        const cleanTalker = stripConciergeStateBlocks(stripThinkingContent(talkerRaw || '')).trim() || fallbackMsg;

        typingBubble.remove();
        $('#mhc_chat_messages').empty();
        appendChatBubble('assistant', cleanTalker);
        chatHistory = [{ role: 'assistant', content: cleanTalker }];
        stageChatHistories[stage] = [...chatHistory];
        if (stage === 'adventure') {
            lastSyncedSnapshots.adventure = snapshotAdventure(activeDossier);
            lastSyncedSnapshots.canon = snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules);
            refreshAdventureStageNote(activeDossier);
        }
        evaluateStepUnlocks();
        updateBlueprintDeck();
        saveDraft();
    } catch (err) {
        typingBubble.remove();
        console.error('[MultiHog Companion] Stage auto-pass error:', err);
        toastr?.error(`Auto-pass failed: ${err.message}`);
    } finally {
        setConciergeBusyState(false);
    }
}

/**
 * Transitions the UI stage controller to targetStep:
 * 'initial' | 'canon' | 'adventure' | 'character'
 */
export async function setAdventureStep(targetStep, opts = {}) {
    if (!['initial', 'canon', 'adventure', 'character'].includes(targetStep)) return;
    if (!unlockedSteps[targetStep] && !opts.force) return;
    if (isGenerating && !opts.force) return;

    // 1. Before leaving current step, save chat history and snapshot
    stageChatHistories[currentAdventureStep] = [...chatHistory];

    if (currentAdventureStep === 'initial' && lastSyncedSnapshots.framing === null) {
        lastSyncedSnapshots.framing = snapshotFraming(activeDossier);
    } else if (currentAdventureStep === 'canon' && lastSyncedSnapshots.canon === null) {
        lastSyncedSnapshots.canon = snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules);
    } else if (currentAdventureStep === 'adventure' && lastSyncedSnapshots.adventure === null) {
        lastSyncedSnapshots.adventure = snapshotAdventure(activeDossier);
    }

    currentAdventureStep = targetStep;

    // 2. Handle step transition logic
    if (targetStep === 'initial') {
        $('.mhc-chat-column').show();
        chatHistory = [...(stageChatHistories.initial || [])];
        renderChatHistoryFromState();
    } else if (targetStep === 'canon') {
        $('.mhc-chat-column').show();
        const framingDiff = lastSyncedSnapshots.framing
            ? computeFramingDiff(lastSyncedSnapshots.framing, snapshotFraming(activeDossier))
            : null;

        if (getStagedCanonEntries().length === 0 && !opts.skipCanonBuild) {
            stageChatHistories.canon = [];
            chatHistory = [];
            $('#mhc_chat_messages').empty();
            appendChatBubble('assistant', '🗃️ Building & organizing Series Bible Canon from your framing...');

            setConciergeBusyState(true);
            try {
                await buildCanonFromFraming({
                    title: activeDossier.meta?.title,
                    premise: activeDossier.meta?.premise,
                    focalLens: activeDossier.meta?.focalLens,
                    tone: activeDossier.meta?.tone,
                }, {
                    send: (msgs, sig) => sendConciergeRequest(msgs, sig),
                    onStatus: msg => toastr?.info(msg),
                    activeDossier,
                });
            } catch (err) {
                console.error('[MultiHog Companion] Canon build error:', err);
                toastr?.error(`Failed building Canon: ${err.message}`);
            } finally {
                setConciergeBusyState(false);
            }

            lastSyncedSnapshots.framing = snapshotFraming(activeDossier);
            lastSyncedSnapshots.canon = snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules);
            unlockedSteps.adventure = true;

            activeDossier.meta = activeDossier.meta || {};
            activeDossier.meta.stageNotes = activeDossier.meta.stageNotes || { framing: '', canon: '', adventure: '' };
            if (activeDossier.meta.premise) {
                activeDossier.meta.stageNotes.framing = `${activeDossier.meta.premise}${activeDossier.meta.focalLens ? ' Focused on: ' + activeDossier.meta.focalLens : ''}`;
            }
            refreshCanonStageNote(activeDossier);

            const canon = getStagedCanonEntries();
            const activeCount = canon.filter(e => !e.disabled).length;
            const disabledCount = canon.filter(e => e.disabled).length;
            const cats = [...new Set(canon.map(e => e.kind))].join(', ') || 'LORE';

            $('#mhc_chat_messages').empty();
            const welcomeText = `📚 **Series Bible Canon Generated!**\n\nI have structured **${canon.length}** canon entries (${cats}).\n• **${activeCount}** active entries in play.\n• **${disabledCount}** background/deferred entries.\n\nYou can review, expand, or toggle entries in the Series Bible on the right, or click **3. 🗺️ Adventure** up top to choose your ruleset engine and forge Episode 1!`;
            appendChatBubble('assistant', welcomeText);
            chatHistory = [{ role: 'assistant', content: welcomeText }];
            stageChatHistories.canon = [...chatHistory];
        } else if (framingDiff?.hasChanges && !opts.skipHarmonization) {
            stageChatHistories.canon = [];
            chatHistory = [];
            $('#mhc_chat_messages').empty();
            appendChatBubble('assistant', '🔄 Harmonizing Canon with your updated Initial framing...');

            try {
                await runStageHarmonizationPass('canon', { upstreamDiff: framingDiff.block });
                lastSyncedSnapshots.framing = snapshotFraming(activeDossier);
            } catch (err) {
                console.error('[MultiHog Companion] Canon harmonization error:', err);
                toastr?.error(`Failed harmonizing Canon: ${err.message}`);
            }
        } else if ((!stageChatHistories.canon || stageChatHistories.canon.length === 0) && getStagedCanonEntries().length > 0 && !opts.skipCanonBuild) {
            lastSyncedSnapshots.framing = snapshotFraming(activeDossier);
            lastSyncedSnapshots.canon = snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules);
            unlockedSteps.adventure = true;

            activeDossier.meta = activeDossier.meta || {};
            activeDossier.meta.stageNotes = activeDossier.meta.stageNotes || { framing: '', canon: '', adventure: '' };
            if (activeDossier.meta.premise) {
                activeDossier.meta.stageNotes.framing = `${activeDossier.meta.premise}${activeDossier.meta.focalLens ? ' Focused on: ' + activeDossier.meta.focalLens : ''}`;
            }
            refreshCanonStageNote(activeDossier);

            const canon = getStagedCanonEntries();
            const activeCount = canon.filter(e => !e.disabled).length;
            const disabledCount = canon.filter(e => e.disabled).length;
            const cats = [...new Set(canon.map(e => e.kind))].join(', ') || 'LORE';

            $('#mhc_chat_messages').empty();
            const welcomeText = `📚 **Series Bible Canon Ready!**\n\nLoaded **${canon.length}** imported canon entries (${cats}).\n• **${activeCount}** active entries in play.\n• **${disabledCount}** background/deferred entries.\n\nYou can review, expand, or toggle entries in the Series Bible on the right, ask me to refine canon or world axioms here, or click **3. 🗺️ Adventure** up top to choose your ruleset engine and forge Episode 1!`;
            appendChatBubble('assistant', welcomeText);
            chatHistory = [{ role: 'assistant', content: welcomeText }];
            stageChatHistories.canon = [...chatHistory];
        } else {
            chatHistory = [...(stageChatHistories.canon || [])];
            renderChatHistoryFromState();
        }
    } else if (targetStep === 'adventure') {
        const rulesetConfirmed = Boolean(activeDossier?.meta?.rulesetConfirmed);
        if (!rulesetConfirmed) {
            chatHistory = [...(stageChatHistories.adventure || [])];
            renderChatHistoryFromState();
        } else {
            $('.mhc-chat-column').show();
            const canonDiff = lastSyncedSnapshots.canon
                ? computeCanonDiff(lastSyncedSnapshots.canon, snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules))
                : null;

            if (canonDiff?.hasChanges && !opts.skipHarmonization) {
                stageChatHistories.adventure = [];
                chatHistory = [];
                $('#mhc_chat_messages').empty();
                appendChatBubble('assistant', '🔄 Harmonizing Episode 1 Adventure with updated Canon...');

                try {
                    await runStageHarmonizationPass('adventure', { upstreamDiff: canonDiff.block });
                    lastSyncedSnapshots.canon = snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules);
                } catch (err) {
                    console.error('[MultiHog Companion] Adventure harmonization error:', err);
                    toastr?.error(`Failed harmonizing Adventure: ${err.message}`);
                }
            } else {
                chatHistory = [...(stageChatHistories.adventure || [])];
                renderChatHistoryFromState();
            }
        }
    } else if (targetStep === 'character') {
        $('.mhc-chat-column').show();
        const canonDiff = lastSyncedSnapshots.canon
            ? computeCanonDiff(lastSyncedSnapshots.canon, snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules))
            : null;
        const advDiff = lastSyncedSnapshots.adventure
            ? computeAdventureDiff(lastSyncedSnapshots.adventure, snapshotAdventure(activeDossier))
            : null;

        const combinedDiff = [
            canonDiff?.hasChanges ? canonDiff.block : '',
            advDiff?.hasChanges ? advDiff.block : '',
        ].filter(Boolean).join('\n\n');

        if (!stageChatHistories.character || stageChatHistories.character.length === 0) {
            // First visit: establish baseline snapshots so future edits are tracked accurately
            lastSyncedSnapshots.adventure = snapshotAdventure(activeDossier);
            lastSyncedSnapshots.canon = snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules);

            chatHistory = [];
            $('#mhc_chat_messages').empty();
            const campTitle = activeDossier?.meta?.title ? ` for **${activeDossier.meta.title}**` : '';
            const startLoc = activeDossier?.theKick?.startingLocation ? ` in *${activeDossier.theKick.startingLocation}*` : '';
            const charGreeting = `👤 **Step 4: Character & Protagonist**\n\nNow let's forge your Protagonist${campTitle}! With our adventure beginning${startLoc}, who would you like to play?\n\n• Tell me your character concept, background, or archetype.\n• Or select an existing SillyTavern persona / character card from the toolbar below.\n• You can also inspect and customize your **📜 Progression Codex** in the side pane.`;
            appendChatBubble('assistant', charGreeting);
            chatHistory = [{ role: 'assistant', content: charGreeting }];
            stageChatHistories.character = [...chatHistory];
        } else if (combinedDiff && !opts.skipHarmonization) {
            // Re-visit with upstream edits: run actual harmonization
            stageChatHistories.character = [];
            chatHistory = [];
            $('#mhc_chat_messages').empty();
            appendChatBubble('assistant', '🔄 Harmonizing Protagonist with updated Adventure & Canon...');

            try {
                await runStageHarmonizationPass('character', { upstreamDiff: combinedDiff });
                lastSyncedSnapshots.adventure = snapshotAdventure(activeDossier);
                lastSyncedSnapshots.canon = snapshotCanon(getStagedCanonEntries(), activeDossier?.worldRules);
            } catch (err) {
                console.error('[MultiHog Companion] Character harmonization error:', err);
                toastr?.error(`Failed harmonizing Character: ${err.message}`);
            }
        } else {
            chatHistory = [...(stageChatHistories.character || [])];
            renderChatHistoryFromState();
        }
    }

    evaluateStepUnlocks();
    updateBlueprintDeck();
    saveDraft();
}

/**
 * Render the Live Blueprint cards from activeDossier via concierge-deck-renderer.js.
 */
export function updateBlueprintDeck() {
    renderBlueprintDeckDom({
        activeDossier,
        currentNavMode,
        currentAdventureStep,
        loadedCampaignOriginTitle,
        attachedSources,
        activeCanonFilter,
        onUpdateCanonFilter: (nextFilter) => { activeCanonFilter = nextFilter; },
        onRenderAttachmentTray: () => renderAttachmentTray(),
    });
}

/**
 * Append a chat bubble to the message stream.
 */
function appendChatBubble(role, text, imageSrc = null, hasDiagnostic = false) {
    return appendChatBubbleDom(role, text, imageSrc, hasDiagnostic);
}

/**
 * Synchronize the Import & Commit Box visibility and state with active imports and staged canon entries.
 */
export function syncImportCommitBoxUI() {
    syncImportCommitBoxDom({
        activeImports,
        isImportCommitPending,
        importStatusText,
        onClearPending: () => { isImportCommitPending = false; },
    });
}

/**
 * Stage a source for Archivist-mode Canon ingest (labels it when total size warrants).
 * Throws and rolls back on failure so failed sources are never attached.
 */
async function stageSourceForCanon(source, label) {
    const sourceTokens = Array.isArray(source.entries)
        ? source.entries.reduce((a, e) => a + estimateTokens(e.content), 0)
        : estimateTokens(source.text);
    const willBeArchivist = decideMode(getStagedTokenTotal() + sourceTokens, getModeOverride()) === 'archivist';
    if (willBeArchivist) {
        isImportCommitPending = true;
        importStatusText = `Cataloguing "${label}" into Canon...`;
    }
    if (!importAbortController) {
        importAbortController = new AbortController();
    }
    startImportProgress(`Canon: ${label}`);
    const timeoutMs = Math.max(30000, (Number(getConciergeConnectionSettings()?.timeoutSec) || 300) * 1000);
    try {
        const res = await stageCanonSource(source, {
            send: (messages, signal) => sendConciergeRequest(messages, signal),
            onStatus: msg => {
                importStatusText = `${label}: ${msg}`;
                syncImportCommitBoxUI();
                toastr?.info(msg);
            },
            signal: importAbortController.signal,
            timeoutMs,
        });
        if (res.mode === 'archivist') {
            toastr?.success(`Archivist mode: ${res.entries.length} canon entries catalogued.`);
        }
        return res;
    } catch (err) {
        unstageCanonSource(source.name);
        if (getStagedCanonEntries().length === 0) isImportCommitPending = false;
        if (importAbortController?.signal?.aborted) {
            toastr?.info(`Import cancelled for "${label}".`);
        } else {
            toastr?.error(`Canon cataloguing failed for "${label}": ${err.message}`);
        }
        throw err;
    } finally {
        importStatusText = '';
        stopImportProgress(`Canon: ${label}`);
    }
}

async function attachLoreSource(name, loreRes) {
    if (currentNavMode === 'new-adventure' && currentAdventureStep === 'initial') {
        stageRawCanonSource({ name, type: 'lore', entries: loreRes.entries });
        if (!attachedSources.some(s => s.name === name)) {
            attachedSources.push({
                id: `lore_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name,
                type: 'lore',
                tokens: Array.isArray(loreRes.entries) ? loreRes.entries.reduce((a, e) => a + estimateTokens(e.content), 0) : 0,
                entries: loreRes.entries,
            });
        }
        evaluateStepUnlocks();
        updateBlueprintDeck();
        toastr?.success(`Attached lorebook "${name}" for Initial Intake.`);
        return;
    }
    await stageSourceForCanon({ name, type: 'lore', entries: loreRes.entries }, name);
    pendingAttachments.push({
        type: 'lore',
        name,
        promptAddition: loreRes.block,
        mode: loreRes.mode,
        entries: loreRes.entries,
        tokens: estimateTokens(loreRes.block),
    });
}

async function stageDocForCanon(name, text) {
    if (currentNavMode === 'new-adventure' && currentAdventureStep === 'initial') {
        stageRawCanonSource({ name, type: 'doc', text });
        if (!attachedSources.some(s => s.name === name)) {
            attachedSources.push({
                id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name,
                type: 'doc',
                tokens: estimateTokens(text),
                text,
            });
        }
        evaluateStepUnlocks();
        updateBlueprintDeck();
        toastr?.success(`Attached document "${name}" for Initial Intake.`);
        return;
    }
    const res = await stageSourceForCanon({ name, type: 'doc', text }, name);
    const words = String(text || '').split(/\s+/).length;
    if (res?.mode === 'vibe' && words > 5000) {
        toastr?.warning(`"${name}" is ${words} words; Quick vibe mode only sends the first 5,000 words. Switch to Big lore mode to catalogue the full text.`);
    }
}

/**
 * Attaches a SillyTavern character card to the Session Zero session.
 * Stages the card into Canon sources (for Step 1 outline & Step 2 Canon build),
 * records it in attachedSources, queues it in pendingAttachments, and refreshes the deck.
 *
 * @param {object} card Normalized character card object
 * @param {File|null} [file=null] Optional uploaded File object
 */
export function attachCharacterCardToSession(card, file = null) {
    if (!card?.name) return;
    const promptAddition = formatCharacterInspirationBlock(card);
    const sourceName = `${card.name} (Character Card)`;

    // Stage raw source for Canon / Step 1 framing outline
    stageRawCanonSource({
        name: sourceName,
        type: 'char',
        rawText: promptAddition,
        text: promptAddition,
        card,
        entries: null,
    });

    // Update attachedSources
    const tokens = estimateTokens(promptAddition);
    const existingIdx = attachedSources.findIndex(s => s.name === sourceName || s.name === card.name);
    const sourceRecord = { name: sourceName, type: 'char', tokens, cardName: card.name };
    if (existingIdx >= 0) attachedSources[existingIdx] = sourceRecord;
    else attachedSources.push(sourceRecord);

    // Push/update pendingAttachments so next chat turn receives promptAddition
    pendingAttachments = pendingAttachments.filter(a => !(a.type === 'char' && a.name === card.name));
    pendingAttachments.push({
        type: 'char',
        file,
        name: card.name,
        sourceName,
        card,
        promptAddition,
        avatar: null,
        tokens,
    });

    renderAttachmentTray();
    evaluateStepUnlocks();
    updateBlueprintDeck();
    saveDraft();
}

/**
 * Render the attachment tray chips via concierge-intake-ui.js.
 */
function renderAttachmentTray() {
    renderAttachmentTrayDom({
        pendingAttachments,
        activeImports,
        onSyncImportCommitBox: syncImportCommitBoxUI,
        onUpdateSendButton: updateSendButtonState,
        onRemoveAttachment: (idx) => {
            const removed = pendingAttachments.splice(idx, 1)[0];
            if (removed) {
                const targetName = removed.sourceName || removed.name;
                if (targetName) {
                    unstageCanonSource(targetName);
                    attachedSources = attachedSources.filter(s => s.name !== targetName && s.name !== removed.name && s.cardName !== removed.name);
                }
                if (removed.type === 'lore' || removed.type === 'doc') {
                    unstageCanonSource(removed.name);
                }
                evaluateStepUnlocks();
                updateBlueprintDeck();
                saveDraft();
            }
            renderAttachmentTray();
        },
    });
}

/**
 * Populate Connection dropdowns.
 */
function updateConnectionDropdowns() {
    const s = getConciergeConnectionSettings();
    const sourceSelect = $('#mhc_concierge_connection_source');
    const profileSelect = $('#mhc_concierge_profile_select');

    sourceSelect.val(s.connectionSource);

    const ctx = SillyTavern.getContext();
    const profiles = ctx.extensionSettings?.connectionManager?.profiles || [];

    profileSelect.empty();
    profileSelect.append('<option value="">-- Select Profile --</option>');
    profiles.forEach(p => {
        profileSelect.append(`<option value="${escapeHtml(String(p.id))}">${escapeHtml(String(p.name || p.id))}</option>`);
    });

    if (s.connectionSource === 'profile') {
        profileSelect.show();
        profileSelect.val(s.connectionProfileId);
    } else {
        profileSelect.hide();
    }
}

/**
 * Populate the Character and Lorebook inspiration dropdowns.
 */
function populateInspirationDropdowns() {
    const ctx = SillyTavern.getContext();

    // 1. ST Characters
    const chars = ctx.characters || [];
    const charSelect = $('#mhc_st_char_select');
    charSelect.empty();
    charSelect.append('<option value="">-- Choose Character --</option>');
    chars.forEach((c, idx) => {
        if (c?.name) {
            charSelect.append(`<option value="${idx}">${escapeHtml(String(c.name))}</option>`);
        }
    });

    // 2. ST Lorebooks
    const loreSelect = $('#mhc_st_lore_select');
    loreSelect.empty();
    loreSelect.append('<option value="">-- Choose Lorebook --</option>');

    let bookNames = [];
    if (Array.isArray(window.world_names)) {
        bookNames = window.world_names;
    } else {
        $('#world_info option').each(function () {
            const txt = $(this).text().trim();
            if (txt && !bookNames.includes(txt)) bookNames.push(txt);
        });
    }

    bookNames.forEach(b => {
        loreSelect.append(`<option value="${escapeHtml(String(b))}">${escapeHtml(String(b))}</option>`);
    });
}

/**
 * Render "where to start" quick-reply chips under the latest assistant bubble.
 */
function renderStartChips(starts) {
    renderStartChipsDom(starts, () => handleUserSend(), () => isGenerating);
}

/**
 * Offer one-click "pull in from Canon" chips for entries the Concierge asked to promote.
 */
function renderPromoteChips(found) {
    renderPromoteChipsDom(found, () => handleUserSend(), () => isGenerating);
}

/**
 * Commit imported world lore into Canon and generate the Archivist setting overview & suggested starts.
 */
export async function handleCommitImportedLore() {
    if (isGenerating || activeImports.length > 0) return;
    const canonEntries = getStagedCanonEntries();
    if (!canonEntries.length) {
        isImportCommitPending = false;
        syncImportCommitBoxUI();
        return;
    }

    const inventoryBlock = buildInventoryBlock(canonEntries);
    const userBubbleEl = appendChatBubble('user', `🗃️ Committed imported world lore (${canonEntries.length} canon entries)`);
    const commitPromptText = `Please review the committed world lore and provide a setting overview / vibe check along with suggested starting points.\n${inventoryBlock}`;
    chatHistory.push({
        role: 'user',
        content: `🗃️ Committed imported world lore (${canonEntries.length} canon entries)`,
        displayContent: `🗃️ Committed imported world lore (${canonEntries.length} canon entries)`,
        llmContent: commitPromptText,
    });

    const stream = document.getElementById('mhc_chat_messages');
    const typingBubble = document.createElement('div');
    typingBubble.className = 'mhc-bubble mhc-bubble-assistant';
    typingBubble.id = 'mhc_typing_indicator';
    typingBubble.innerHTML = '<i class="mhc-stage">🗃️ The Archivist is reviewing the catalogued lore...</i><div class="mhc-stream-preview" style="margin-top:6px;font-size:0.78em;opacity:0.65;white-space:pre-wrap;word-break:break-word;"></div>';
    if (stream) {
        stream.appendChild(typingBubble);
        stream.scrollTop = stream.scrollHeight;
    }

    const turn = { controller: new AbortController(), cancelled: false };
    activeTurn = turn;
    setConciergeBusyState(true);
    $('#mhc_import_commit_btn').prop('disabled', true).text('⏳ Generating Overview...');
    $('#mhc_import_add_more_btn').hide();
    $('#mhc_import_use_vibe_btn').hide();
    $('#mhc_import_cancel_btn').text('⏹ Stop Overview').show();
    $('#mhc_stop_btn').show();

    let lastPreviewAt = 0;
    const llm = (messages) => sendConciergeRequest(messages, turn.controller.signal, {
        onProgress: ({ content, thinking, chars, thinkingChars }) => {
            const now = Date.now();
            if (now - lastPreviewAt < 150) return;
            lastPreviewAt = now;
            const prev = typingBubble.querySelector('.mhc-stream-preview');
            if (!prev) return;
            const tail = (content || thinking || '').slice(-220).replace(/\s+/g, ' ');
            const looping = detectRepetition(content || thinking || '');
            prev.textContent = `${looping ? '⚠️ repeating… ' : ''}${chars} chars${thinkingChars ? ` + ${thinkingChars} thinking` : ''} — …${tail}`;
            const box = document.getElementById('mhc_chat_messages');
            if (box) box.scrollTop = box.scrollHeight;
        },
    });

    try {
        const reply = await llm([
            { role: 'system', name: 'System', content: buildArchivistBriefingPrompt() },
            { role: 'user', name: 'Player', content: commitPromptText },
        ]);
        if (turn.cancelled || turn.controller.signal.aborted) return;
        const cleanedReply = stripThinkingContent(reply || '').trim();
        const { text: briefingText, starts } = parseSuggestedStarts(cleanedReply);
        if (!briefingText) {
            throw new Error('Archivist briefing failed: the LLM returned an empty response.');
        }
        typingBubble.remove();
        appendChatBubble('assistant', briefingText);
        renderStartChips(starts);
        chatHistory.push({ role: 'assistant', content: briefingText });
        markBriefed();
        pendingAttachments = pendingAttachments.filter(a => a.type !== 'doc' && a.type !== 'lore');
        isImportCommitPending = false;
        renderAttachmentTray();
        if (!isVectorsWorldInfoEnabled(extension_settings)) {
            toastr?.info('Tip: enable SillyTavern → Vector Storage → "Enable for World Info" so Canon entries also match by meaning, not just keywords.');
        }
        saveDraft();
    } catch (err) {
        typingBubble?.remove();
        userBubbleEl?.remove();
        if (chatHistory.length && chatHistory[chatHistory.length - 1]?.content?.startsWith('🗃️ Committed imported world lore')) {
            chatHistory.pop();
        }
        isImportCommitPending = true;
        syncImportCommitBoxUI();
        if (turn.controller.signal.aborted) {
            toastr?.info('Archivist overview cancelled.');
        } else {
            toastr?.error(`Overview generation failed: ${err.message}`);
        }
    } finally {
        activeTurn = null;
        $('#mhc_stop_btn').hide();
        $('#mhc_import_cancel_btn').text('⏹ Cancel Import');
        $('#mhc_import_add_more_btn').show();
        setConciergeBusyState(false);
    }
}

/**
 * Synchronize the Send / Commit button state, icon, and tooltip based on input & attachments.
 */
export function updateSendButtonState() {
    updateSendButtonStateDom({
        isGenerating,
        pendingAttachmentsCount: pendingAttachments.length,
    });
}

/**
 * Process a user submission.
 */
async function handleUserSend() {
    if (isGenerating) return;
    if ($('#mhc_send_btn').prop('disabled')) return;

    const input = $('#mhc_chat_input');
    const text = input.val().trim();
    if (!text && !pendingAttachments.length) return;

    // Rollback snapshot: a failed/stopped turn restores everything to exactly this state.
    const rollback = {
        dossier: JSON.parse(JSON.stringify(activeDossier)),
        historyLength: chatHistory.length,
        changelogLength: changelog.length,
        text,
        attachments: [...pendingAttachments],
    };

    input.val('');
    const attachmentsToProcess = [...pendingAttachments];
    pendingAttachments = [];
    renderAttachmentTray();

    // 1. Process attachments into prompt additions
    let imageSrcForDisplay = null;
    let imagePayload = null;
    let documentPromptAdditions = '';

    // Big lore: the model sees a compact Canon inventory instead of raw lore/doc blocks.
    const canonEntries = getCurrentMode() === 'archivist' ? getStagedCanonEntries() : [];
    const useCanonInventory = canonEntries.length > 0;
    const briefingTurn = currentNavMode !== 'new-adventure' && shouldBrief();
    if (useCanonInventory && (briefingTurn || attachmentsToProcess.some(a => a.type === 'lore' || a.type === 'doc'))) {
        documentPromptAdditions += buildInventoryBlock(canonEntries);
    }

    for (const att of attachmentsToProcess) {
        if (att.type === 'image') {
            imageSrcForDisplay = att.dataUrl;
            imagePayload = {
                type: 'image_url',
                image_url: { url: att.dataUrl },
            };
            if (!activeDossier.protagonist.portraitSrc) {
                activeDossier.protagonist.portraitSrc = att.dataUrl;
            }
        } else if (att.type === 'doc') {
            if (useCanonInventory) continue;
            documentPromptAdditions += formatDocumentPromptBlock(att.name, att.text, 5000, activeDossier?.protagonist?.name || '');
        } else if (att.type === 'char') {
            documentPromptAdditions += `\n${att.promptAddition}\n`;
        } else if (att.type === 'chat') {
            documentPromptAdditions += formatChatTranscriptPromptBlock(att.chatData, att.name, 40, activeDossier?.protagonist?.name || '');
        } else if (att.type === 'lore') {
            if (useCanonInventory) continue;
            documentPromptAdditions += `\n${att.promptAddition}\n`;
        }
    }

    // Big lore (post-briefing): add the full canon for what the player is asking about, plus
    // any entries the Concierge asked to promote last turn. Already-shown entries aren't repeated.
    if (useCanonInventory && !briefingTurn) {
        const forced = resolvePromoteRequests(pendingPromotions, canonEntries).found;
        pendingPromotions = [];
        const slice = [
            ...forced,
            ...retrieveCanonSlice(canonEntries, text, { exclude: getPromotedSet() }),
        ].filter((e, i, a) => a.indexOf(e) === i);
        if (slice.length) {
            documentPromptAdditions += buildFocusBlock(slice);
            markSlicePromoted(slice);
        }
    }

    const rawUserText = (text + (documentPromptAdditions ? `\n${documentPromptAdditions}` : '')).trim();
    const fullUserText = resolveCardMacros(rawUserText, activeDossier?.protagonist?.name || '');

    // Display user bubble
    const displayUserText = text || '(Provided inspiration details)';
    const userBubbleEl = appendChatBubble('user', displayUserText, imageSrcForDisplay);

    // Format LLM message payload
    let userMsgLlmContent;
    if (imagePayload) {
        const rulesetLabel = activeDossier?.meta?.ruleset === 'fae' ? 'FAE' : 'PbtA';
        userMsgLlmContent = [
            { type: 'text', text: fullUserText || `Please analyze this inspiration image for our ${rulesetLabel} campaign.` },
            imagePayload,
        ];
    } else {
        userMsgLlmContent = fullUserText;
    }

    chatHistory.push({
        role: 'user',
        content: displayUserText,
        displayContent: displayUserText,
        llmContent: userMsgLlmContent,
        imageSrc: imageSrcForDisplay,
    });

    // Show typing bubble
    const stream = document.getElementById('mhc_chat_messages');
    const typingBubble = document.createElement('div');
    typingBubble.className = 'mhc-bubble mhc-bubble-assistant';
    typingBubble.id = 'mhc_typing_indicator';
    typingBubble.innerHTML = '<i class="mhc-stage">🎩 The Concierge is contemplating the fiction...</i><div class="mhc-stream-preview" style="margin-top:6px;font-size:0.78em;opacity:0.65;white-space:pre-wrap;word-break:break-word;"></div>';
    stream.appendChild(typingBubble);
    stream.scrollTop = stream.scrollHeight;

    const turn = { controller: new AbortController(), cancelled: false };
    activeTurn = turn;
    setConciergeBusyState(true);
    $('#mhc_stop_btn').show();

    const setStage = (html) => {
        const el = typingBubble.querySelector('.mhc-stage');
        if (el) el.innerHTML = html;
        const prev = typingBubble.querySelector('.mhc-stream-preview');
        if (prev) prev.textContent = '';
    };
    // Live stream preview (direct Ollama/OpenAI endpoints): char counter + tail of output so loops are visible.
    let lastPreviewAt = 0;
    const llm = (messages) => sendConciergeRequest(messages, turn.controller.signal, {
        onProgress: ({ content, thinking, chars, thinkingChars }) => {
            const now = Date.now();
            if (now - lastPreviewAt < 150) return;
            lastPreviewAt = now;
            const prev = typingBubble.querySelector('.mhc-stream-preview');
            if (!prev) return;
            const tail = (content || thinking || '').slice(-220).replace(/\s+/g, ' ');
            const looping = detectRepetition(content || thinking || '');
            prev.textContent = `${looping ? '⚠️ repeating… ' : ''}${chars} chars${thinkingChars ? ` + ${thinkingChars} thinking` : ''} — …${tail}`;
            const box = document.getElementById('mhc_chat_messages');
            if (box) box.scrollTop = box.scrollHeight;
        },
    });
    const recentHistory = () => chatHistory.slice(-MAX_PASS_HISTORY);

    try {
        // ── Archivist briefing turn: summarize the catalogued lore and ask where to start ──
        if (briefingTurn) {
            const typingStage = typingBubble.querySelector('.mhc-stage');
            if (typingStage) typingStage.innerHTML = '<i>🗃️ The Archivist is reviewing the catalogued lore...</i>';
            const reply = await llm([
                { role: 'system', name: 'System', content: buildArchivistBriefingPrompt() },
                { role: 'user', name: 'Player', content: userMsgLlmContent },
            ]);
            if (turn.cancelled) return;
            const cleanedReply = stripThinkingContent(reply || '').trim();
            const { text: briefingText, starts } = parseSuggestedStarts(cleanedReply);
            if (!briefingText) {
                throw new Error('Archivist briefing failed: the LLM returned an empty response.');
            }
            typingBubble.remove();
            appendChatBubble('assistant', briefingText);
            renderStartChips(starts);
            chatHistory.push({ role: 'assistant', content: briefingText });
            markBriefed();
            if (!isVectorsWorldInfoEnabled(extension_settings)) {
                toastr?.info('Tip: enable SillyTavern → Vector Storage → "Enable for World Info" so Canon entries also match by meaning, not just keywords.');
            }
            saveDraft();
            return;
        }

        const refreshNameRagSeedsIfNeeded = async () => {
            if (extension_settings?.multihog_companion?.nameRagEnhanceConcierge === false || extension_settings?.multihog_companion?.enableNameRag === false) {
                return;
            }
            const genreKey = activeDossier?.meta?.systemKey || activeDossier?.meta?.system || 'fantasy';
            const premiseKey = (activeDossier?.meta?.premise || '').trim().slice(0, 80);
            const nextKey = `${genreKey}|${premiseKey}`;
            if (!activeNameRagSeeds || activeNameRagKey !== nextKey) {
                try {
                    const seeds = await buildNameRagSeedsForConcierge({
                        genre: genreKey,
                        premise: activeDossier?.meta?.premise || '',
                        limit: 8,
                    });
                    if (seeds) {
                        activeNameRagSeeds = seeds;
                        activeNameRagKey = nextKey;
                    }
                } catch (_) {}
            }
        };

        await refreshNameRagSeedsIfNeeded();

        const preTurnDossier = JSON.parse(JSON.stringify(activeDossier));

        const formatHistoryMessage = (m) => {
            if (m.role === 'assistant') {
                const cleanContent = stripConciergeStateBlocks(m.content) || m.content;
                const reportPrefix = m.builderReport ? `[BUILDER_REPORT: ${m.builderReport}]\n\n` : '';
                let assistantName = 'Concierge';
                if (currentNavMode === 'new-adventure') {
                    if (currentAdventureStep === 'initial') {
                        assistantName = 'Initial_Concierge';
                    } else if (currentAdventureStep === 'canon') {
                        assistantName = 'Canon_Archivist';
                    } else if (currentAdventureStep === 'adventure') {
                        assistantName = activeDossier?.meta?.rulesetConfirmed
                            ? `${String(activeDossier.meta.ruleset).toUpperCase()}_Adventure_Concierge`
                            : 'Adventure_Concierge';
                    } else if (currentAdventureStep === 'character') {
                        const ruleset = activeDossier?.meta?.ruleset || 'PbtA';
                        assistantName = `${String(ruleset).toUpperCase()}_Character_Concierge`;
                    }
                } else {
                    const activeAdapter = systemRegistry.get(systemRegistry.detectRuleset(activeDossier));
                    assistantName = activeAdapter?.getAssistantName() || 'Living_World_Concierge';
                }
                return {
                    role: 'assistant',
                    name: assistantName,
                    content: `${reportPrefix}${cleanContent}`,
                };
            }
            return {
                role: m.role,
                name: 'Player',
                content: m.llmContent ?? m.content,
            };
        };

        const typingEl = document.getElementById('mhc_typing_indicator');

        // ── Stage 1: The Builder (Pass 1 — Contemplation & Extraction) ─────
        if (typingEl) {
            setStage('<i>🎩 The Concierge is contemplating &amp; scaffolding the blueprint...</i>');
        }

        let builderPromptContent = '';
        if (currentNavMode === 'new-adventure') {
            const stagedCanon = getStagedCanonEntries();
            if (currentAdventureStep === 'initial') {
                builderPromptContent = buildStage1InitialBuilderPrompt(activeDossier, extractSourcesStructuralOutline());
            } else if (currentAdventureStep === 'canon') {
                builderPromptContent = buildStage2CanonBuilderPrompt(activeDossier, stagedCanon);
            } else if (currentAdventureStep === 'adventure') {
                builderPromptContent = buildStage3AdventureBuilderPrompt(activeDossier, stagedCanon);
            } else if (currentAdventureStep === 'character') {
                builderPromptContent = buildStage4CharacterBuilderPrompt(activeDossier, stagedCanon);
            }
        } else {
            builderPromptContent = buildConciergeBuilderContext(activeDossier, changelog, activeNameRagSeeds, getStagedCanonEntries());
        }

        const builderMessages = [
            {
                role: 'system',
                name: 'System',
                content: builderPromptContent,
            },
            ...recentHistory().map(formatHistoryMessage),
        ];

        let builderAttempts = 0;
        const maxBuilderAttempts = 2;
        let builderRawResponse = '';
        let builderReport = null;
        let builderFailed = false;
        let currentBuilderMessages = [...builderMessages];
        const diagnosticAttempts = [];

        let latestNameRagResolutions = [];

        while (builderAttempts < maxBuilderAttempts) {
            builderAttempts++;
            builderRawResponse = await llm(currentBuilderMessages);
            const preNameRagResponse = builderRawResponse;
            let turnNameRagResolutions = [];

            // Resolve unique Name Diversity placeholders ([[NAME:...]]) via NameRAG before parsing
            if (extension_settings?.multihog_companion?.enableNameRag !== false) {
                try {
                    const resolved = await resolveDossierNamePlaceholders(builderRawResponse, activeDossier, { returnDetails: true, canonEntries: getStagedCanonEntries() });
                    builderRawResponse = resolved.text;
                    turnNameRagResolutions = resolved.resolutions || [];
                    if (turnNameRagResolutions.length > 0) {
                        latestNameRagResolutions = turnNameRagResolutions;
                    }
                } catch (resErr) {
                    console.warn('[MultiHog Companion] Placeholder name resolution error:', resErr);
                }
            }

            builderReport = applyDossierUpdates(
                builderRawResponse,
                activeDossier,
                currentNavMode === 'new-adventure' ? { stageScope: currentAdventureStep } : {},
            );

            diagnosticAttempts.push({
                attempt: builderAttempts,
                rawResponse: builderRawResponse,
                rawResponseBeforeNameRag: preNameRagResponse,
                nameRagResolutions: turnNameRagResolutions,
                errors: builderReport.errors,
                hasMutations: builderReport.hasMutations,
                isNoop: builderReport.isNoop,
                builderSummary: builderReport.builderSummary,
                report: builderReport,
            });

            if (builderReport.hasMutations || builderReport.isNoop) {
                if (currentNavMode === 'new-adventure' && currentAdventureStep === 'canon' && builderReport.canonMutations?.length > 0) {
                    applyCanonMutationsToStore(builderReport.canonMutations);
                    builderReport.hasMutations = true;
                }
                break;
            }

            // If syntax errors occurred and attempts remain, retry with error feedback
            if (builderAttempts < maxBuilderAttempts && builderReport.errors.length > 0) {
                if (typingEl) {
                    setStage('<i>🎩 The Concierge is recalibrating the blueprint...</i>');
                }
                currentBuilderMessages = [
                    ...builderMessages,
                    { role: 'assistant', name: 'Concierge_Builder', content: clipRetryEcho(builderRawResponse) },
                    {
                        role: 'system',
                        name: 'System',
                        content: `[PARSER_ERROR: Blueprint update contained errors: ${builderReport.errors.join('; ')}. Please correct these syntax errors and re-emit the [UPDATE_DOSSIER] block.]`,
                    },
                ];
            } else if (builderAttempts < maxBuilderAttempts && !builderReport.hasMutations && !builderReport.isNoop) {
                if (typingEl) {
                    setStage('<i>🎩 The Concierge is recalibrating the blueprint...</i>');
                }
                currentBuilderMessages = [
                    ...builderMessages,
                    { role: 'assistant', name: 'Concierge_Builder', content: clipRetryEcho(builderRawResponse) },
                    {
                        role: 'system',
                        name: 'System',
                        content: `[PARSER_ERROR: No [UPDATE_DOSSIER] or [NOOP] block found in output. You must emit either an [UPDATE_DOSSIER] block containing blueprint directives or a [NOOP] block.]`,
                    },
                ];
            }
        }

        const finalStatus = classifyBuilderReport(builderReport);
        builderFailed = (finalStatus === 'SYNTAX_ERROR' || finalStatus === 'UNRECOGNIZED_OUTPUT');

        let builderSummaryText = '';
        let critiqueResult = null;
        let refinerReportResult = null;
        const appliedChangesThisTurn = [];

        if (finalStatus === 'MUTATED') {
            activeDossier = builderReport.updatedDossier;
            if (currentNavMode === 'new-adventure' && currentAdventureStep === 'canon' && builderReport.canonMutations?.length > 0) {
                refreshCanonStageNote(activeDossier, builderReport.builderSummary || builderReport.changes?.join('; ') || '');
            } else if (currentNavMode === 'new-adventure' && currentAdventureStep === 'adventure') {
                refreshAdventureStageNote(activeDossier);
            }
            const now = new Date();
            const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
            (builderReport.changes || []).forEach(c => {
                changelog.push(`[${timeStr}] ${c}`);
                appliedChangesThisTurn.push(c);
            });
            updateBlueprintDeck();
            saveDraft();
            builderSummaryText = builderReport.builderSummary || builderReport.changes.join('; ') || 'Blueprint updated';

            // Refresh NameRAG seeds if genre or premise changed during Pass 1
            await refreshNameRagSeedsIfNeeded();

            // ── Stage 1a-bis: Step 3 Ruleset Architect Recalibration (max 1x per turn) ──
            if (currentNavMode === 'new-adventure' && currentAdventureStep === 'adventure' && builderReport?.recalibrateRuleset) {
                try {
                    if (typingEl) {
                        setStage('<i>⚙️ Ruleset Architect is recalibrating genre, stats &amp; archetypes...</i>');
                    }
                    const stagedCanon = getStagedCanonEntries();
                    const archResult = await runRulesetArchitect({
                        dossier: activeDossier,
                        canonEntries: stagedCanon,
                        send: llm,
                        tweakRequest: builderReport.recalibrateRuleset,
                    });
                    applyRulesetArchitectResult(archResult);
                    updateBlueprintDeck();
                    saveDraft();

                    if (typingEl) {
                        setStage('<i>🎩 Updating Episode 1 blueprint with recalibrated ruleset...</i>');
                    }
                    const recalBuilderSys = buildStage3AdventureBuilderPrompt(activeDossier, stagedCanon);
                    const recalMsgs = [
                        { role: 'system', name: 'System', content: recalBuilderSys },
                        ...recentHistory().map(formatHistoryMessage),
                        {
                            role: 'system',
                            name: 'System',
                            content: `[RULESET_ARCHITECT_UPDATED: ${archResult.summary}. Active genre is now "${archResult.systemLabel}". Update any affected Episode 1 stage elements (do NOT re-emit [RECALIBRATE_RULESET]).]`,
                        },
                    ];
                    let recalRaw = await llm(recalMsgs);
                    if (extension_settings?.multihog_companion?.enableNameRag !== false) {
                        try {
                            const resolved = await resolveDossierNamePlaceholders(recalRaw, activeDossier, { returnDetails: true, canonEntries: getStagedCanonEntries() });
                            recalRaw = resolved.text;
                            if (resolved.resolutions?.length) latestNameRagResolutions.push(...resolved.resolutions);
                        } catch (resErr) {
                            console.warn('[MultiHog Companion] NameRAG error on recalibrated Step 3 pass:', resErr);
                        }
                    }
                    const recalReport = applyDossierUpdates(recalRaw, activeDossier, { stageScope: 'adventure', preserveConfigKeys: AGNOSTIC_CONFIG_KEYS });
                    diagnosticAttempts.push({
                        attempt: 'ruleset-recalibration',
                        rulesetArchitect: archResult,
                        rawResponse: recalRaw,
                        errors: recalReport.errors,
                        hasMutations: recalReport.hasMutations,
                        builderSummary: recalReport.builderSummary,
                    });
                    if (recalReport.hasMutations) {
                        activeDossier = recalReport.updatedDossier;
                        (recalReport.changes || []).forEach(c => {
                            changelog.push(`[${timeStr}] ${c}`);
                            appliedChangesThisTurn.push(c);
                        });
                        updateBlueprintDeck();
                        saveDraft();
                        builderSummaryText = `${archResult.summary}; ${recalReport.builderSummary || recalReport.changes.join('; ')}`;
                    } else {
                        builderSummaryText = archResult.summary || builderSummaryText;
                    }
                } catch (archErr) {
                    console.warn('[MultiHog Companion] Step 3 Ruleset Architect recalibration failed:', archErr);
                }
            }

            // ── Stage 1a-ter: Delegated MultiHog Game System Wizard Pass (max 1x per turn) ──
            if (builderReport?.designGameSystem) {
                if (typingEl) {
                    setStage('<i>🧙 MultiHog Game System Wizard is designing the custom HUD tracker...</i>');
                }
                const wizRes = await runDelegatedGameSystemDesign(builderReport.designGameSystem, llm);
                if (wizRes?.customModule) {
                    diagnosticAttempts.push({
                        attempt: 'game-system-wizard',
                        concept: builderReport.designGameSystem,
                        rawResponse: wizRes.rawResponse,
                        usedWizardParser: wizRes.usedWizardParser,
                        customModule: wizRes.customModule,
                    });
                    builderSummaryText = `${builderSummaryText}; Game System Wizard built [${wizRes.customModule.tag}] "${wizRes.customModule.label}"`;
                }
            }

            // ── Stage 1b: Smart-Gated Blueprint Judge / Critic Pass & Second-Pass Refiner ──
            const isLightweightStage = currentNavMode === 'new-adventure' && (currentAdventureStep === 'initial' || currentAdventureStep === 'canon');
            const shouldJudge = !isLightweightStage && shouldRunContemplativeJudgePass({
                prevDossier: preTurnDossier,
                updatedDossier: activeDossier,
                builderReport,
                hasAttachments: attachmentsToProcess.length > 0,
            });

            if (shouldJudge) {
                try {
                    if (typingEl) {
                        setStage('<i>⚖️ The Concierge is grading blueprint depth &amp; entanglement...</i>');
                    }
                    const activeStageScope = currentNavMode === 'new-adventure' ? currentAdventureStep : null;
                    const stagedCanonForJudge = getStagedCanonEntries();
                    const criticMessages = [
                        {
                            role: 'system',
                            name: 'System',
                            content: buildConciergeCriticContext(
                                activeDossier,
                                displayUserText,
                                builderSummaryText,
                                builderReport.contemplation || activeDossier.contemplation,
                                { stage: activeStageScope, canonEntries: stagedCanonForJudge },
                            ),
                        },
                        {
                            role: 'user',
                            name: 'Player',
                            content: systemRegistry.get(systemRegistry.detectRuleset(activeDossier)).getCritiqueUserInstruction(),
                        },
                    ];

                    const criticRawResponse = await llm(criticMessages);
                    critiqueResult = parseDossierCritique(criticRawResponse);

                    if (critiqueResult.shouldRevise) {
                        if (typingEl) {
                            setStage(`<i>🔨 The Concierge is executing a second architectural pass (${critiqueResult.grade} · ${critiqueResult.score}/100)...</i>`);
                        }
                        const refinerMessages = [
                            {
                                role: 'system',
                                name: 'System',
                                content: buildConciergeRefinerContext(activeDossier, changelog, critiqueResult, activeNameRagSeeds, { stage: activeStageScope, canonEntries: stagedCanonForJudge }),
                            },
                            ...recentHistory().map(formatHistoryMessage),
                            {
                                role: 'user',
                                name: 'System',
                                content: `Execute the Blueprint Judge's refinement directives now (${critiqueResult.directives.join('; ')}). Emit only the delta [UPDATE_DOSSIER] block.`,
                            },
                        ];

                        let refinerRawResponse = await llm(refinerMessages);
                        let refinerNameRagResolutions = [];
                        if (extension_settings?.multihog_companion?.enableNameRag !== false) {
                            try {
                                const resolvedRefiner = await resolveDossierNamePlaceholders(refinerRawResponse, activeDossier, { returnDetails: true, canonEntries: getStagedCanonEntries() });
                                refinerRawResponse = resolvedRefiner.text;
                                refinerNameRagResolutions = resolvedRefiner.resolutions || [];
                                if (refinerNameRagResolutions.length > 0) {
                                    latestNameRagResolutions = [...latestNameRagResolutions, ...refinerNameRagResolutions];
                                }
                            } catch (_) {}
                        }

                        const refinerReport = applyDossierUpdates(
                            refinerRawResponse,
                            activeDossier,
                            currentNavMode === 'new-adventure' ? { stageScope: currentAdventureStep, preserveConfig: true } : {},
                        );
                        refinerReportResult = refinerReport;

                        diagnosticAttempts.push({
                            attempt: `${builderAttempts}b (Refiner)`,
                            rawResponse: refinerRawResponse,
                            nameRagResolutions: refinerNameRagResolutions,
                            errors: refinerReport.errors,
                            hasMutations: refinerReport.hasMutations,
                            isNoop: refinerReport.isNoop,
                            builderSummary: refinerReport.builderSummary,
                            report: refinerReport,
                        });

                        if (refinerReport.hasMutations) {
                            activeDossier = refinerReport.updatedDossier;
                            if (currentNavMode === 'new-adventure' && currentAdventureStep === 'adventure') {
                                refreshAdventureStageNote(activeDossier);
                            }
                            (refinerReport.changes || []).forEach(c => {
                                changelog.push(`[${timeStr} · Pass 2] ${c}`);
                                appliedChangesThisTurn.push(c);
                            });
                            if (refinerReport.designGameSystem && !builderReport?.designGameSystem) {
                                if (typingEl) {
                                    setStage('<i>🧙 MultiHog Game System Wizard is designing the custom HUD tracker...</i>');
                                }
                                await runDelegatedGameSystemDesign(refinerReport.designGameSystem, llm);
                            }
                            updateBlueprintDeck();
                            saveDraft();
                            const refinerSummaryPart = refinerReport.builderSummary || refinerReport.changes.join('; ');
                            builderSummaryText = `${builderSummaryText} [Refined in Pass 2 (${critiqueResult.grade}): ${refinerSummaryPart}]`;
                        }
                    }
                } catch (judgeErr) {
                    throw judgeErr;
                }
            }
        } else if (finalStatus === 'NOOP') {
            builderSummaryText = `NOOP (${builderReport.builderSummary || 'No blueprint changes requested'})`;
        } else if (finalStatus === 'SYNTAX_ERROR') {
            builderSummaryText = `SYNTAX_ERROR: ${builderReport.errors.join('; ')}`;
        } else {
            builderSummaryText = `UNRECOGNIZED_OUTPUT: No [UPDATE_DOSSIER] or [NOOP] block detected.`;
        }

        const transactionRecord = {
            timestamp: new Date().toISOString(),
            systemEngine: activeDossier?.meta?.systemKey || 'fantasy',
            userPrompt: displayUserText,
            builderRequest: {
                messages: currentBuilderMessages,
            },
            attempts: diagnosticAttempts,
            finalStatus,
            builderSummary: builderSummaryText,
            contemplation: builderReport?.contemplation || activeDossier?.contemplation || null,
            critique: critiqueResult,
            refinerPass: refinerReportResult,
            nameRagResolutions: latestNameRagResolutions,
            activeDossierSnapshot: JSON.parse(JSON.stringify(activeDossier)),
        };
        window._mhcLastBuilderTransaction = transactionRecord;
        window._lastConciergeBuilderDiagnostic = transactionRecord;
        renderDebugInspectorView(transactionRecord);

        // ── Stage 2: The Talker (Conversational Session Zero GM) ───────────
        if (typingEl) {
            setStage('<i>🎩 The Concierge is contemplating the fiction...</i>');
        }

        const talkerInstruction = buildTalkerInstructionNotice(finalStatus, builderSummaryText, builderReport?.errors, latestNameRagResolutions, appliedChangesThisTurn);

        let talkerPromptContent = '';
        if (currentNavMode === 'new-adventure') {
            const stagedCanon = getStagedCanonEntries();
            if (currentAdventureStep === 'initial') {
                talkerPromptContent = buildStage1InitialTalkerPrompt(activeDossier, extractSourcesStructuralOutline());
            } else if (currentAdventureStep === 'canon') {
                talkerPromptContent = buildStage2CanonTalkerPrompt(activeDossier, stagedCanon);
            } else if (currentAdventureStep === 'adventure') {
                talkerPromptContent = buildStage3AdventureTalkerPrompt(activeDossier, stagedCanon);
            } else if (currentAdventureStep === 'character') {
                talkerPromptContent = buildStage4CharacterTalkerPrompt(activeDossier, stagedCanon);
            }
        } else {
            talkerPromptContent = buildConciergeTalkerContext(activeDossier, changelog, activeNameRagSeeds);
        }

        const talkerMessages = [
            {
                role: 'system',
                name: 'System',
                content: talkerPromptContent,
            },
            ...recentHistory().map(formatHistoryMessage),
            {
                role: 'system',
                name: 'System',
                content: talkerInstruction,
            },
        ];

        const talkerResponse = await llm(talkerMessages);
        const finalChatBubbleText = (stripConciergeStateBlocks(talkerResponse) || talkerResponse || '').trim();
        if (!finalChatBubbleText) {
            throw new Error('The Concierge Talker returned an empty response.');
        }

        if (turn.cancelled) return;
        typingBubble.remove();

        // Big lore: the Concierge may request canon entries it can't see in full yet.
        if (useCanonInventory) {
            const requested = parsePromoteRequests(`${builderRawResponse}\n${finalChatBubbleText}`);
            const { found } = resolvePromoteRequests(requested, getStagedCanonEntries());
            if (found.length) {
                pendingPromotions = found.map(e => e.name);
                renderPromoteChips(found);
            }
        }

        // Render clean bubble to the user (with debug trace button if failure occurred)
        appendChatBubble('assistant', finalChatBubbleText, null, Boolean(builderFailed));

        // Record clean conversation text and builder report in history
        chatHistory.push({
            role: 'assistant',
            content: finalChatBubbleText,
            builderReport: builderSummaryText,
        });
        stageChatHistories[currentAdventureStep] = [...chatHistory];
        evaluateStepUnlocks();
        updateBlueprintDeck();
        saveDraft();
    } catch (err) {
        // Reset already tore down this turn's UI/state; nothing to roll back.
        if (turn.cancelled) return;
        typingBubble.remove();

        // Roll the turn back completely so nothing dangles and the user can simply resend.
        activeDossier = rollback.dossier;
        chatHistory.length = Math.min(chatHistory.length, rollback.historyLength);
        changelog.length = Math.min(changelog.length, rollback.changelogLength);
        userBubbleEl?.remove();
        pendingAttachments = rollback.attachments;
        renderAttachmentTray();
        $('#mhc_chat_input').val(rollback.text);
        updateBlueprintDeck();
        saveDraft();

        const kind = classifyTurnAbort(err);
        if (kind === 'user') {
            globalThis.toastr?.info('Generation stopped. Your message was restored — edit it or press Send to retry.', 'PbtA Concierge');
        } else {
            console.error('[PbtA Concierge] Request failed:', err);
            const hint = kind === 'loop'
                ? 'The model got stuck repeating itself and was stopped. Your message was restored — press Send to retry (a lower temperature, repeat penalty, or a different model can help).'
                : kind === 'timeout'
                    ? `${err.message} Your message was restored — press Send to retry.`
                    : `${err.message || String(err)} Your message was restored — press Send to retry.`;
            appendChatBubble('assistant', `⚠️ **Concierge request stopped:** ${hint}`);
            globalThis.toastr?.warning(kind === 'loop' ? 'Local model loop detected — generation stopped.' : 'Concierge request failed.', 'PbtA Concierge');
        }
    } finally {
        if (activeTurn === turn) {
            activeTurn = null;
            $('#mhc_stop_btn').hide();
            setConciergeBusyState(false);
        }
    }
}

/**
 * Handle file input or dropped files.
 */
async function handleFilesSelected(files) {
    for (const file of Array.from(files)) {
        startImportProgress(file.name);
        try {
            // 1. Try Character Card (PNG metadata or JSON)
            let handledAsCard = false;
            try {
                const card = await parseCharacterFile(file);
                if (card) {
                    handledAsCard = true;
                    attachCharacterCardToSession(card, file);
                    toastr?.success(`Imported character: "${card.name}".`);

                    // If character card embeds a world book, import that too!
                    if (card.characterBook) {
                        startImportProgress(`${card.name}'s Worldbook`);
                        try {
                            const loreRes = await processLorebookForConcierge(
                                `${card.name}'s Lorebook`,
                                card.characterBook,
                                msg => {
                                    isImportCommitPending = true;
                                    importStatusText = msg;
                                    syncImportCommitBoxUI();
                                    toastr?.info(msg);
                                },
                                card.name,
                            );
                            await attachLoreSource(`${card.name}'s Lorebook`, loreRes);
                            toastr?.info(`Imported embedded worldbook for "${card.name}".`);
                        } catch (err) {
                            toastr?.error(`Embedded worldbook for "${card.name}" could not be imported: ${err.message}`);
                        }
                        finally {
                            stopImportProgress(`${card.name}'s Worldbook`);
                        }
                    }
                    renderAttachmentTray();
                    continue;
                }
            } catch (_) {}

            if (handledAsCard) continue;

            // 2. Try Lorebook JSON (has entries)
            if (file.name.endsWith('.json')) {
                let handledAsLore = false;
                try {
                    const text = await file.text();
                    const json = JSON.parse(text);
                    if (json.entries && (typeof json.entries === 'object' || Array.isArray(json.entries))) {
                        handledAsLore = true;
                        const loreRes = await processLorebookForConcierge(
                            file.name.replace(/\.json$/i, ''),
                            json,
                            msg => {
                                isImportCommitPending = true;
                                importStatusText = msg;
                                syncImportCommitBoxUI();
                                toastr?.info(msg);
                            },
                            activeDossier?.protagonist?.name || '',
                        );
                        await attachLoreSource(file.name.replace(/\.json$/i, ''), loreRes);
                        toastr?.success(`Imported lorebook: "${file.name}" (${loreRes.mode === 'synthesized' ? 'Synthesized' : 'Direct'}).`);
                        renderAttachmentTray();
                        continue;
                    }
                } catch (err) {
                    if (handledAsLore) {
                        toastr?.error(`Lorebook "${file.name}" could not be imported: ${err.message}`);
                    }
                }
                if (handledAsLore) continue;
            }

            // 3. Fallback to image or document
            if (file.type.startsWith('image/')) {
                try {
                    const dataUrl = await readImageAsDataUrl(file);
                    pendingAttachments.push({
                        type: 'image',
                        file,
                        name: file.name,
                        dataUrl,
                    });
                } catch (err) {
                    toastr?.error(`Could not read image "${file.name}": ${err.message}`);
                }
            } else {
                let doc;
                try {
                    doc = await extractDocumentContent(file);
                } catch (err) {
                    toastr?.error(`Could not parse document "${file.name}": ${err.message}`);
                    continue;
                }
                if (doc.type === 'chat') {
                    pendingAttachments.push({
                        type: 'chat',
                        file,
                        name: doc.chatData?.charName ? `${doc.chatData.charName} (Chat)` : doc.filename,
                        chatData: doc.chatData,
                        tokens: estimateTokens(JSON.stringify(doc.chatData || '')),
                    });
                    toastr?.success(`Imported prior chat log: "${doc.chatData?.charName || doc.filename}" (${doc.chatData?.messages?.length || 0} messages).`);
                } else {
                    toastr?.info(`Extracted text from "${doc.filename}".`);
                    try {
                        await stageDocForCanon(doc.filename, doc.text);
                        pendingAttachments.push({
                            type: 'doc',
                            file,
                            name: doc.filename,
                            text: doc.text,
                            tokens: estimateTokens(doc.text),
                        });
                    } catch (_) {
                        /* stageSourceForCanon already toasted the error */
                    }
                }
            }
        } finally {
            stopImportProgress(file.name);
        }
    }
    renderAttachmentTray();
    evaluateStepUnlocks();
    updateBlueprintDeck();
    saveDraft();
}

/**
 * Determines whether a campaign dossier was genuinely created via Session Zero Concierge
 * (as opposed to an auto-scaffolded stub from the Level-Up/Character Desk).
 *
 * @param {object} dossier
 * @returns {boolean}
 */
export function isConciergeCreatedDossier(dossier) {
    if (!dossier || typeof dossier !== 'object') return false;
    if (dossier.meta?.isStub === true || dossier.meta?.autoScaffolded === true) return false;
    if (dossier.meta?.conciergeCreated === true) return true;
    if (isDossierEmptyOrUntouched(dossier)) return false;
    // For legacy Concierge dossiers created prior to the conciergeCreated flag:
    // Must have genuine Session Zero world/adventure structure (not just a protagonist + progressionBlueprint stub)
    const hasWorldOrAdventure = Boolean(
        (dossier.meta?.premise && dossier.meta.premise.trim()) ||
        (dossier.theKick?.startingLocation && dossier.theKick.startingLocation.trim()) ||
        (dossier.theKick?.incitingIncident && dossier.theKick.incitingIncident.trim()) ||
        (Array.isArray(dossier.npcs) && dossier.npcs.length > 0) ||
        (Array.isArray(dossier.maps) && dossier.maps.length > 0) ||
        (Array.isArray(dossier.monsters) && dossier.monsters.length > 0) ||
        (Array.isArray(dossier.factions) && dossier.factions.length > 0) ||
        (Array.isArray(dossier.worldRules?.axioms) && dossier.worldRules.axioms.length > 0) ||
        (dossier.world?.overview && dossier.world.overview.trim())
    );
    return hasWorldOrAdventure;
}

/**
 * Reconciles a loaded FAE campaign dossier's protagonist pools against the live
 * `[CHARACTER]` state memo so stale/extra pools (e.g. an orphaned 4th `Body` pool)
 * never appear in the Living World Concierge Blueprint.
 */
function reconcileFaePoolsFromLiveMemo(dossier, rpgSettings, candidateIds = []) {
    if (!dossier || dossier.meta?.ruleset !== 'fae') return dossier;
    let liveMemo = '';
    for (const cid of candidateIds) {
        const partMemo = rpgSettings?.chatStates?.[cid]?.currentMemo;
        if (typeof partMemo === 'string' && /\[CHARACTER\]/i.test(partMemo)) {
            liveMemo = partMemo;
            break;
        }
    }
    if (!liveMemo && typeof rpgSettings?.currentMemo === 'string' && /\[CHARACTER\]/i.test(rpgSettings.currentMemo)) {
        liveMemo = rpgSettings.currentMemo;
    }
    if (!liveMemo) return dossier;

    const liveFae = parseFaeStateFromMemo(liveMemo, dossier.meta?.systemKey || 'cosmic_horror');
    if (liveFae?.pools && Object.keys(liveFae.pools).length > 0) {
        dossier.protagonist = dossier.protagonist || {};
        dossier.protagonist.pools = liveFae.pools;
        dossier.pools = liveFae.pools;
    }
    return dossier;
}

/**
 * Find and heal active campaign dossier from memory or World Info for a given chat (or active chat).
 * @param {string|null} [targetChatId=null]
 * @returns {Promise<object|null>}
 */
export async function loadActiveCampaignDossier(targetChatId = null) {
    const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
    const currentChatId = targetChatId
        || (typeof globalThis._rpgCurrentChatId === 'function' ? globalThis._rpgCurrentChatId() : null)
        || ctx?.getCurrentChatId?.()
        || ctx?.chatId
        || ctx?.chatMetadata?.chat_id
        || '';
    const rpgSettings = ctx?.extensionSettings?.rpg_tracker;
    const candidateIds = getCandidateChatIds(currentChatId, rpgSettings);

    // 1. Primary Source: Check explicit CompanionActiveCartridge record (persisted in line 1 of chat .jsonl)
    const activeCart = getCompanionActiveCartridge(currentChatId, rpgSettings);
    if (activeCart?.dossier && isConciergeCreatedDossier(activeCart.dossier)) {
        return reconcileFaePoolsFromLiveMemo(healAndNormalizeDossier(activeCart.dossier), rpgSettings, candidateIds);
    }

    // 2. Check candidate chatStates partitions in memory
    const compSettings = (typeof extension_settings !== 'undefined' ? extension_settings?.multihog_companion : null)
        || globalThis.extension_settings?.multihog_companion;
    for (const chatStatesMap of [rpgSettings?.chatStates, compSettings?.chatStates]) {
        if (!chatStatesMap) continue;
        for (const cid of candidateIds) {
            const part = chatStatesMap[cid];
            if (!part) continue;
            const canonical = getPartitionDossier(part);
            if (canonical && isConciergeCreatedDossier(canonical)) {
                return reconcileFaePoolsFromLiveMemo(healAndNormalizeDossier(canonical), rpgSettings, candidateIds);
            }
            for (const key of ['pbtaCampaignDossier', 'faeCampaignDossier', 'campaignDossier', 'companionDossier']) {
                if (part[key] && part[key] !== canonical && isConciergeCreatedDossier(part[key])) {
                    return reconcileFaePoolsFromLiveMemo(healAndNormalizeDossier(part[key]), rpgSettings, candidateIds);
                }
            }
        }
    }

    // 3. Fallback: Check World Info books
    const cleanId = currentChatId ? currentChatId.replace(/\.jsonl$/i, '').trim() : '';
    const bookCandidates = [
        ctx?.chatMetadata?.world_info,
        cleanId ? `Campaign_${cleanId}` : null,
        (!cleanId && !ctx?.chatMetadata?.world_info) ? 'Campaign_PbtA' : null,
    ].filter(Boolean);

    for (const book of bookCandidates) {
        try {
            const data = await fetchWorldInfoBook(book);
            if (!data?.entries) continue;
            for (const entry of Object.values(data.entries)) {
                if (entry?.comment?.includes('CAMPAIGN_DOSSIER') ||
                    entry?.comment?.includes('PbtA Concierge') ||
                    entry?.key?.includes('campaign_dossier') ||
                    entry?.content?.includes('CAMPAIGN DOSSIER')) {
                    const parsed = parseMarkdownToDossier(entry.content);
                    if (parsed && isConciergeCreatedDossier(parsed)) {
                        return reconcileFaePoolsFromLiveMemo(parsed, rpgSettings, candidateIds);
                    }
                }
            }
        } catch (_) {}
    }
    return null;
}

/**
 * Dynamically evaluate whether the '🔄 Sync to Active Game' button should be shown.
 * Shows the button ONLY if:
 * 1. The currently active chat has an ongoing campaign (loadActiveCampaignDossier returns non-null).
 * 2. An active campaign was loaded into Session Zero (loadedCampaignOriginChatId or dossier origin).
 * 3. The currently active chat matches the origin chat of the loaded campaign (or campaign identity matches).
 *
 * @param {string|null} [targetChatId=null]
 * @returns {Promise<boolean>} Whether the button is visible
 */
export async function updateSyncButtonState(targetChatId = null) {
    const syncBtn = $('#mhc_sync_active_campaign_btn');
    if (!syncBtn.length) return false;

    // Strict Track Guard: Sync button only appears if in living-world mode OR if viewing the origin chat of a loaded campaign
    if (currentNavMode !== 'living-world' && !loadedCampaignOriginChatId) {
        console.log('EARLY EXIT: Not living-world and no loadedCampaignOriginChatId');
        syncBtn.hide();
        return false;
    }

    const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
    const currentChatId = targetChatId
        || (typeof globalThis._rpgCurrentChatId === 'function' ? globalThis._rpgCurrentChatId() : null)
        || ctx?.getCurrentChatId?.()
        || ctx?.chatId
        || ctx?.chatMetadata?.chat_id
        || '';

    let activeRunning = null;
    try {
        activeRunning = await loadActiveCampaignDossier(currentChatId);
    } catch (_) {}

    // Check 1: If current chat has no active running campaign, we can never sync to it
    if (!activeRunning) {
        if (syncBtn.length) syncBtn.hide();
        return false;
    }

    // Check 2: Session Zero must have an active dossier with content
    if (!activeDossier || isDossierEmptyOrUntouched(activeDossier)) {
        if (syncBtn.length) syncBtn.hide();
        return false;
    }

    // Check 3: Chat affinity check
    const originId = loadedCampaignOriginChatId || activeDossier._originChatId;
    const originTitle = (loadedCampaignOriginTitle || activeDossier._originCampaignTitle || '').trim().toLowerCase();
    const runningTitle = (activeRunning.meta?.title || '').trim().toLowerCase();
    const activeDossierTitle = (activeDossier.meta?.title || '').trim().toLowerCase();

    let matches = false;

    if (originId && currentChatId) {
        const currentCandidates = getCandidateChatIds(currentChatId);
        const originCandidates = getCandidateChatIds(originId);
        if (currentCandidates.some(id => originCandidates.includes(id))) {
            matches = true;
        }
    }

    // Fallback: If titles match explicitly between running campaign and loaded campaign
    if (!matches && originTitle && runningTitle && originTitle === runningTitle) {
        matches = true;
    } else if (!matches && !originId && runningTitle && activeDossierTitle && runningTitle === activeDossierTitle && runningTitle !== 'untitled pbta campaign') {
        matches = true;
    }

    if (matches) {
        if (syncBtn.length) syncBtn.show();
        return true;
    } else {
        if (syncBtn.length) syncBtn.hide();
        return false;
    }
}

/**
 * Refreshes active chat context indicators in Concierge:
 * - Updates 'Load Active Campaign' button with current chat's adventure title.
 * - Updates 'Sync to Active Game' button visibility based on chat affinity.
 *
 * @param {string|null} [targetChatId=null]
 */
export async function refreshConciergeActiveContext(targetChatId = null) {
    try {
        const activeRunning = await loadActiveCampaignDossier(targetChatId);
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const currentChatId = targetChatId
            || (typeof globalThis._rpgCurrentChatId === 'function' ? globalThis._rpgCurrentChatId() : null)
            || ctx?.getCurrentChatId?.()
            || ctx?.chatId
            || ctx?.chatMetadata?.chat_id
            || '';

        if (activeRunning) {
            $('.mhc-mode-nav-btn[data-nav-mode="living-world"]').show();
            const rawTitle = (activeRunning.meta?.title || '').trim();
            const hasCustomTitle = rawTitle && !isDefaultUntitledCampaignTitle(rawTitle);
            const displayTitle = hasCustomTitle ? rawTitle : 'Active Game';
            $('#mhc_active_game_title').text(displayTitle);
            $('#mhc_active_game_label').show().attr('title', `Active Campaign: ${displayTitle}`);

            if (loadedCampaignOriginChatId && currentChatId) {
                const currentCandidates = getCandidateChatIds(currentChatId);
                const originCandidates = getCandidateChatIds(loadedCampaignOriginChatId);
                if (currentCandidates.some(id => originCandidates.includes(id))) {
                    currentNavMode = 'living-world';
                    const navBtns = $('.mhc-mode-nav-btn');
                    if (typeof navBtns.removeClass === 'function') navBtns.removeClass('active');
                    if (typeof navBtns.css === 'function') navBtns.css({ background: 'transparent', color: '#9ca3af' });
                    const lwBtn = $('.mhc-mode-nav-btn[data-nav-mode="living-world"]');
                    if (typeof lwBtn.addClass === 'function') lwBtn.addClass('active');
                    if (typeof lwBtn.css === 'function') lwBtn.css({ background: 'rgba(59, 130, 246, 0.35)', color: '#93c5fd' });
                    $('#mhc_new_adventure_stepper').hide();
                }
            }
        } else {
            $('.mhc-mode-nav-btn[data-nav-mode="living-world"]').hide();
            $('#mhc_active_game_label').hide();
            if (currentNavMode === 'living-world') {
                currentNavMode = 'new-adventure';
                const navBtns = $('.mhc-mode-nav-btn');
                if (typeof navBtns.removeClass === 'function') navBtns.removeClass('active');
                if (typeof navBtns.css === 'function') navBtns.css({ background: 'transparent', color: '#9ca3af' });
                const naBtn = $('.mhc-mode-nav-btn[data-nav-mode="new-adventure"]');
                if (typeof naBtn.addClass === 'function') naBtn.addClass('active');
                if (typeof naBtn.css === 'function') naBtn.css({ background: 'rgba(59, 130, 246, 0.35)', color: '#93c5fd' });
                $('#mhc_new_adventure_stepper').show();
            }
        }

        await updateSyncButtonState(targetChatId);
    } catch (_) {}
}

export function getLoadedCampaignOrigin() {
    return {
        originChatId: loadedCampaignOriginChatId,
        originCampaignTitle: loadedCampaignOriginTitle,
    };
}

export function setLoadedCampaignOrigin(chatId, title = null, dossier = null) {
    loadedCampaignOriginChatId = chatId;
    loadedCampaignOriginTitle = title;
    if (chatId) {
        currentNavMode = 'living-world';
    } else {
        currentNavMode = 'new-adventure';
    }
    if (dossier) {
        activeDossier = dossier;
    }
    if (activeDossier) {
        activeDossier._originChatId = chatId;
        activeDossier._originCampaignTitle = title;
    }
}

/**
 * Switch active tab in the Concierge modal ('cards', 'raw', or 'debug').
 * Strictly scoped to #mhc_concierge_modal and guarantees elements are shown/unhidden.
 *
 * @param {string} [tabId='cards']
 */
export function setConciergeTab(tabId = 'cards') {
    const modal = typeof globalThis.$ === 'function' ? globalThis.$('#mhc_concierge_modal') : null;
    if (!modal || !modal.length) return;

    if (typeof modal.find === 'function') {
        const tabBtns = modal.find('.mhc-dossier-tabs .mhc-tab-btn');
        if (typeof tabBtns?.removeClass === 'function') tabBtns.removeClass('active');
        const activeBtn = modal.find(`.mhc-dossier-tabs .mhc-tab-btn[data-tab="${tabId}"]`);
        if (typeof activeBtn?.addClass === 'function') activeBtn.addClass('active');

        const tabPanels = modal.find('.mhc-dossier-column > .mhc-tab-content');
        if (typeof tabPanels?.removeClass === 'function') tabPanels.removeClass('active');
        if (typeof tabPanels?.hide === 'function') tabPanels.hide();

        const target = modal.find(`#mhc_tab_${tabId}`);
        if (typeof target?.addClass === 'function') target.addClass('active');
        if (typeof target?.show === 'function') target.show();
    }

    if (tabId === 'debug') {
        renderDebugInspectorView();
    } else if (tabId === 'progression') {
        renderProgressionTabView();
    } else if (tabId === 'raw') {
        $('#mhc_raw_markdown_text').val(serializeDossierToMarkdown(activeDossier));
    }
}

/**
 * Renders the polymorphic Progression Codex & Archetype Architect view inside the Progression tab.
 */
export function renderProgressionTabView() {
    const modal = typeof globalThis.$ === 'function' ? globalThis.$('#mhc_concierge_modal') : null;
    if (!modal || !modal.length) return;
    const container = modal.find('#mhc_progression_tab_mount');
    if (!container.length) return;

    renderProgressionArchitect(container, {
        dossier: activeDossier,
        ruleset: activeDossier?.meta?.ruleset,
        onUpdate: (updatedDossier) => {
            activeDossier = updatedDossier;
            saveDraft();
            updateBlueprintDeck();
        },
    });
}

/**
 * Transitions the Concierge between the Active Game Track ('living-world')
 * and the Session Zero Sandbox Track ('new-adventure').
 *
 * @param {'new-adventure'|'living-world'} targetMode
 * @returns {Promise<boolean>} Whether the track transition succeeded
 */
export async function switchToTrack(targetMode) {
    if (targetMode === 'living-world') {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const currentChatId = (typeof globalThis._rpgCurrentChatId === 'function' ? globalThis._rpgCurrentChatId() : null)
            || ctx?.getCurrentChatId?.()
            || ctx?.chatId
            || '';
        if (!currentChatId) {
            toastr?.warning('No active chat selected.', 'Living World');
            return false;
        }
        const campaignDossier = await loadActiveCampaignDossier(currentChatId);
        if (!campaignDossier) {
            toastr?.warning('No active campaign dossier found for the current chat.', 'Living World');
            return false;
        }

        // Snapshot current session-zero state before switching to living-world
        if (currentNavMode === 'new-adventure') {
            snapshotCurrentToSessionZeroTrack();
            saveDraft();
        }

        currentNavMode = 'living-world';
        lastActiveConciergeMode = 'living-world';
        try {
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem('mhc_last_concierge_desk', 'living-world');
            }
        } catch (_) {}

        $('.mhc-mode-nav-btn').removeClass('active').css({ background: 'transparent', color: '#9ca3af' });
        $('.mhc-mode-nav-btn[data-nav-mode="living-world"]').addClass('active').css({ background: 'rgba(59, 130, 246, 0.35)', color: '#93c5fd' });

        // Hydrate livingWorldTrack (including {prefix}_Canon from World Info when available)
        let hydratedCanon = Array.isArray(campaignDossier.canonLorebookEntries) ? [...campaignDossier.canonLorebookEntries] : [];
        if (!hydratedCanon.length) {
            try {
                const rpgSettings = ctx?.extensionSettings?.rpg_tracker || extension_settings?.rpg_tracker;
                const prefix = resolveCanonicalCampaignPrefix(currentChatId, {
                    adventureTitle: campaignDossier.meta?.title || '',
                    rpgSettings,
                });
                if (prefix) {
                    const wiCanon = await readStagedCanonFromBook(prefix);
                    if (wiCanon.length > 0) hydratedCanon = wiCanon;
                }
            } catch (_) {}
        }

        const track = conciergeStore.hydrateLivingWorld(currentChatId, healAndNormalizeDossier(campaignDossier), {
            stagedCanonEntries: hydratedCanon,
        });
        loadedCampaignOriginChatId = track.chatId;
        loadedCampaignOriginTitle = track.campaignTitle;
        activeDossier = track.dossier;
        setStagedCanonEntries(track.stagedCanonEntries);
        chatHistory = track.chatHistory;
        renderChatHistoryFromState();

        $('#mhc_new_adventure_stepper').hide();
        $('.mhc-chat-column').show();
        $('#mhc_tab_progression_btn').show();
        $('#mhc_save_draft_btn').hide();
        $('#mhc_reset_session_btn').hide();
        $('#mhc_reopen_last_finalized_btn').hide();
        $('#mhc_send_starter_msg_label').hide();
        $('#mhc_launch_campaign_btn').hide();
        $('#mhc_reopen_in_concierge_btn').show();
        $('#mhc_fork_campaign_btn').show();
        $('#mhc_sync_active_campaign_btn').show();

        updateBlueprintDeck();
        setConciergeTab('cards');
        await updateSyncButtonState(currentChatId);
        toastr?.info(`Loaded Living World Dossier for "${livingWorldTrack.campaignTitle || 'Active Campaign'}"`, 'Living World');
        return true;
    } else if (targetMode === 'new-adventure') {
        if (currentNavMode === 'living-world') {
            conciergeStore.snapshotToLivingWorld({ dossier: activeDossier, chatHistory });
        }

        currentNavMode = 'new-adventure';
        lastActiveConciergeMode = 'new-adventure';
        try {
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.setItem('mhc_last_concierge_desk', 'new-adventure');
            }
        } catch (_) {}

        $('.mhc-mode-nav-btn').removeClass('active').css({ background: 'transparent', color: '#9ca3af' });
        $('.mhc-mode-nav-btn[data-nav-mode="new-adventure"]').addClass('active').css({ background: 'rgba(59, 130, 246, 0.35)', color: '#93c5fd' });

        restoreSessionZeroTrack();
        loadedCampaignOriginChatId = null;
        loadedCampaignOriginTitle = null;

        renderChatHistoryFromState();

        $('#mhc_new_adventure_stepper').show();
        $('#mhc_save_draft_btn').show();
        $('#mhc_reset_session_btn').show();
        $('#mhc_send_starter_msg_label').show();
        $('#mhc_launch_campaign_btn').show();
        $('#mhc_reopen_in_concierge_btn').hide();
        $('#mhc_fork_campaign_btn').hide();
        $('#mhc_sync_active_campaign_btn').hide();
        updateReopenLastButtonVisibility();

        evaluateStepUnlocks();
        updateBlueprintDeck();
        setConciergeTab('cards');
        return true;
    }
    return false;
}

function updateReopenLastButtonVisibility() {
    const btn = $('#mhc_reopen_last_finalized_btn');
    if (currentNavMode === 'living-world') {
        btn.hide();
        return;
    }
    const snap = conciergeStore.loadLastFinalizedSnapshot();
    if (snap?.dossier) {
        btn.attr('title', `Reopen "${snap.title || 'Last Finalized Campaign'}" in the full 4-tab Concierge`).show();
    } else {
        btn.hide();
    }
}

/**
 * Rehydrates `{prefix}_Canon` entries from World Info for a given dossier + chatId if needed.
 */
async function resolveCanonForReopen(sourceDossier, chatId = '') {
    if (Array.isArray(livingWorldTrack.stagedCanonEntries) && livingWorldTrack.stagedCanonEntries.length > 0) {
        return [...livingWorldTrack.stagedCanonEntries];
    }
    const localCanon = getStagedCanonEntries();
    if (localCanon.length > 0) return [...localCanon];

    try {
        const ctx = typeof SillyTavern !== 'undefined' ? SillyTavern.getContext() : null;
        const rpgSettings = ctx?.extensionSettings?.rpg_tracker || extension_settings?.rpg_tracker;
        const prefix = resolveCanonicalCampaignPrefix(chatId || loadedCampaignOriginChatId || '', {
            adventureTitle: sourceDossier?.meta?.title || '',
            rpgSettings,
        });
        if (prefix) {
            return await readStagedCanonFromBook(prefix);
        }
    } catch (_) {}
    return [];
}

/**
 * Reopens the active Living World campaign back into the full 4-tab Session Zero Concierge,
 * preserving its exact original title, confirmed ruleset, and Canon lorebook so the user can
 * tweak any tab, import more lore, and re-finalize cleanly (wipe & restart or save as new version).
 */
export async function reopenActiveCampaignInConcierge() {
    if (conciergeStore.hasSessionZeroProgress()) {
        const title = sessionZeroTrack.dossier?.meta?.title || 'Untitled Session Zero';
        const ok = await showConciergeConfirm({
            icon: '↩️',
            title: 'Overwrite Session Zero Draft?',
            message: `An in-progress draft ("${title}") exists in Session Zero Concierge.\n\nReopening "${livingWorldTrack.campaignTitle || 'Active Campaign'}" will replace this draft. Continue?`,
            confirmLabel: '↩️ Reopen & Replace',
            confirmColor: '#d97706',
        });
        if (!ok) return false;
    }

    const sourceDossier = livingWorldTrack.dossier || activeDossier;
    if (!sourceDossier || isDossierEmptyOrUntouched(sourceDossier)) {
        toastr?.warning('No active campaign dossier available to reopen.', 'Reopen in Concierge');
        return false;
    }

    const rehydratedCanon = await resolveCanonForReopen(sourceDossier, livingWorldTrack.chatId || loadedCampaignOriginChatId || '');
    resetConciergeState({ showGreeting: false });
    conciergeStore.reopenInSessionZero(sourceDossier, { stagedCanonEntries: rehydratedCanon });

    await switchToTrack('new-adventure');
    saveDraft();
    toastr?.success(
        `Reopened "${sourceDossier.meta?.title || 'Campaign'}" in full 4-tab Concierge!`,
        'Reopened in Concierge',
    );
    return true;
}

/**
 * Restores the most recently finalized Session Zero snapshot back into the 4-tab Concierge.
 */
export async function reopenLastFinalizedCampaign() {
    const snap = conciergeStore.loadLastFinalizedSnapshot();
    if (!snap?.dossier) {
        toastr?.info('No recently finalized campaign snapshot found.', 'Reopen Last');
        return false;
    }

    if (conciergeStore.hasSessionZeroProgress()) {
        const title = sessionZeroTrack.dossier?.meta?.title || 'Untitled Session Zero';
        const ok = await showConciergeConfirm({
            icon: '↩️',
            title: 'Replace Current Draft?',
            message: `An in-progress draft ("${title}") exists in Session Zero Concierge.\n\nRestoring "${snap.title || 'Last Finalized Campaign'}" will replace this draft. Continue?`,
            confirmLabel: '↩️ Restore Snapshot',
            confirmColor: '#d97706',
        });
        if (!ok) return false;
    }

    resetConciergeState({ showGreeting: false });
    conciergeStore.reopenInSessionZero(snap.dossier, {
        stagedCanonEntries: snap.stagedCanonEntries || [],
        attachedSources: snap.attachedSources || [],
        lastSyncedSnapshots: snap.lastSyncedSnapshots || null,
    });

    await switchToTrack('new-adventure');
    saveDraft();
    toastr?.success(
        `Restored "${snap.title || 'Campaign'}" into Session Zero Concierge!`,
        'Snapshot Restored',
    );
    return true;
}

/**
 * Clones the active Living World campaign into the Session Zero track
 * so the player can branch off or forge an alternate adventure.
 */
export async function forkActiveCampaignToSessionZero() {
    const hasExistingSessionProgress = conciergeStore.hasSessionZeroProgress();

    if (hasExistingSessionProgress) {
        const title = sessionZeroTrack.dossier?.meta?.title || 'Untitled Session Zero';
        const ok = await showConciergeConfirm({
            icon: '🍴',
            title: 'Overwrite Session Zero Draft?',
            message: `An in-progress draft ("${title}") exists in Session Zero Concierge.\n\nForking "${livingWorldTrack.campaignTitle || 'Active Campaign'}" will overwrite this draft with a clone of the active world. Continue?`,
            confirmLabel: '🍴 Fork & Overwrite',
            confirmColor: '#2563eb',
        });
        if (!ok) return false;
    }

    const sourceDossier = livingWorldTrack.dossier || activeDossier;
    if (!sourceDossier || isDossierEmptyOrUntouched(sourceDossier)) {
        toastr?.warning('No active campaign dossier available to fork.', 'Fork Campaign');
        return false;
    }

    const rehydratedCanon = await resolveCanonForReopen(sourceDossier, livingWorldTrack.chatId || loadedCampaignOriginChatId || '');
    resetConciergeState({ showGreeting: false });
    conciergeStore.forkToSessionZero(sourceDossier, { stagedCanonEntries: rehydratedCanon });

    await switchToTrack('new-adventure');
    toastr?.success('Campaign cloned into Session Zero Concierge!', 'Forked as New Campaign');
    return true;
}

/**
 * Bind modal DOM events.
 */
export function bindModalEvents() {
    if (modalInitialized) return;
    modalInitialized = true;

    // Close
    $('#mhc_concierge_close').on('click', () => {
        saveDraft();
        $('#mhc_concierge_modal').fadeOut(180);
    });

    // Connection controls
    $('#mhc_concierge_connection_source').on('change', function () {
        const val = $(this).val();
        updateConciergeConnectionSettings({ conciergeConnectionSource: val });
        updateConnectionDropdowns();
    });

    $('#mhc_concierge_profile_select').on('change', function () {
        updateConciergeConnectionSettings({ conciergeConnectionProfileId: $(this).val() });
    });

    // Inspiration Toolbar: ST Character Picker
    $('#mhc_pick_st_char_btn').on('click', () => {
        if (isGenerating) return;
        $('#mhc_st_char_select').toggle();
    });

    $('#mhc_st_char_select').on('change', async function () {
        const idx = $(this).val();
        if (idx === '') return;
        $(this).hide();
        $(this).val('');

        const ctx = SillyTavern.getContext();
        const rawChar = ctx.characters?.[idx];
        if (!rawChar) return;

        const charLabel = rawChar.name || 'Character';
        startImportProgress(charLabel);
        try {
            const avatarUrl = rawChar.avatar ? `/characters/${encodeURIComponent(rawChar.avatar)}` : null;
            const card = normalizeCharacterCard(rawChar, avatarUrl);
            if (!card) return;

            attachCharacterCardToSession(card, null);
            toastr?.success(`Imported character: "${card.name}".`);

            if (card.characterBook) {
                startImportProgress(`${card.name}'s Worldbook`);
                try {
                    const loreRes = await processLorebookForConcierge(
                        `${card.name}'s Lorebook`,
                        card.characterBook,
                        msg => {
                            isImportCommitPending = true;
                            importStatusText = msg;
                            syncImportCommitBoxUI();
                            toastr?.info(msg);
                        },
                        card.name,
                    );
                    await attachLoreSource(`${card.name}'s Lorebook`, loreRes);
                    renderAttachmentTray();
                    toastr?.info(`Imported embedded worldbook for "${card.name}".`);
                } catch (err) {
                    toastr?.error(`Embedded worldbook for "${card.name}" could not be imported: ${err.message}`);
                }
                finally {
                    stopImportProgress(`${card.name}'s Worldbook`);
                }
            }
        } finally {
            stopImportProgress(charLabel);
        }
    });

    // Inspiration Toolbar: ST Lorebook Picker
    $('#mhc_pick_st_lore_btn').on('click', () => {
        if (isGenerating) return;
        $('#mhc_st_lore_select').toggle();
    });

    $('#mhc_st_lore_select').on('change', async function () {
        const bookName = $(this).val();
        if (!bookName) return;
        $(this).hide();
        $(this).val('');

        startImportProgress(bookName);
        try {
            toastr?.info(`Loading lorebook "${bookName}"...`);
            const bookData = await fetchWorldInfoBook(bookName);
            if (!bookData) {
                toastr?.error(`Could not load lorebook "${bookName}".`);
                return;
            }

            const loreRes = await processLorebookForConcierge(
                bookName,
                bookData,
                msg => {
                    isImportCommitPending = true;
                    importStatusText = msg;
                    syncImportCommitBoxUI();
                    toastr?.info(msg);
                },
                activeDossier?.protagonist?.name || '',
            );
            await attachLoreSource(bookName, loreRes);
            renderAttachmentTray();
            toastr?.success(`Imported lorebook: "${bookName}" (${loreRes.mode === 'synthesized' ? 'Synthesized' : 'Direct'}).`);
        } catch (err) {
            toastr?.error(`Lorebook import failed: ${err.message}`);
        } finally {
            stopImportProgress(bookName);
        }
    });

    // Import & Commit Box actions
    $('#mhc_import_add_more_btn').on('click', () => $('#mhc_file_input').click());
    $('#mhc_import_commit_btn').on('click', handleCommitImportedLore);
    $('#mhc_import_cancel_btn').on('click', () => {
        if (activeTurn) {
            activeTurn.controller.abort();
            return;
        }
        if (importAbortController) {
            try { importAbortController.abort(); } catch (_) {}
            importAbortController = null;
        }
        activeImports = [];
        isImportCommitPending = false;
        renderAttachmentTray();
    });
    $('#mhc_import_use_vibe_btn').on('click', () => {
        setModeOverride('vibe');
        isImportCommitPending = false;
        renderAttachmentTray();
        toastr?.info('Switched to Quick Vibe mode (chat prompt will use the first 5,000 words).');
    });

    // Send on button or Enter (Shift+Enter for newline)
    $('#mhc_send_btn').on('click', handleUserSend);
    $('#mhc_stop_btn').on('click', () => {
        if (activeTurn) activeTurn.controller.abort();
    });
    $('#mhc_chat_input').on('input propertychange', updateSendButtonState);
    $('#mhc_chat_input').on('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!$('#mhc_send_btn').prop('disabled')) {
                handleUserSend();
            }
        }
    });

    // Attachment button & file input
    $('#mhc_attach_btn').on('click', () => $('#mhc_file_input').click());
    $('#mhc_file_input').on('change', function () {
        if (this.files && this.files.length) {
            handleFilesSelected(this.files);
            this.value = '';
        }
    });

    // Drag and drop onto chat stream
    const dropArea = document.getElementById('mhc_concierge_modal');
    dropArea.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); });
    dropArea.addEventListener('drop', e => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer?.files?.length) {
            handleFilesSelected(e.dataTransfer.files);
        }
    });

    // Campaign Title manual edit interaction
    $('#mhc_deck_edit_title_btn, #mhc_deck_campaign_title').on('click', () => {
        const currentTitle = isDefaultUntitledCampaignTitle(activeDossier.meta?.title) ? '' : (activeDossier.meta?.title || '');
        const newTitle = window.prompt('Enter campaign title (2-3 words recommended):', currentTitle);
        if (newTitle !== null) {
            const clean = newTitle.trim().replace(/[\\/:*?"<>|]/g, '');
            if (clean) {
                activeDossier.meta = activeDossier.meta || {};
                activeDossier.meta.title = clean;
                changelog.push(`Renamed campaign title to "${clean}"`);
                updateBlueprintDeck();
                saveDraft();
            }
        }
    });

    // [CATALOG: DOM-12] See LISTENERS.md — Open Custom Game System / HUD Tracker in MultiHog Game System Wizard
    $('#mhc_deck_edit_wizard_btn').on('click', async (e) => {
        e.stopPropagation();
        const currentMod = activeDossier?.worldRules?.customModule;
        if (!currentMod) return;
        await openBlueprintGameSystemInWizard(currentMod, {
            onSave: (updated) => {
                activeDossier.worldRules = activeDossier.worldRules || {};
                activeDossier.worldRules.customModule = updated;
                changelog.push(`Updated Game System (${updated.label || updated.tag}) via Wizard`);
                updateBlueprintDeck();
                saveDraft();
            },
        });
    });

    // Custom HUD Tracker Module dismiss / remove button
    $('#mhc_deck_remove_custom_mod_btn').on('click', (e) => {
        e.stopPropagation();
        if (activeDossier.worldRules) {
            activeDossier.worldRules.customModule = null;
            changelog.push('Removed custom HUD tracker module');
            updateBlueprintDeck();
            saveDraft();
        }
    });

    // 4-Step Stepper bar navigation
    $('#mhc_concierge_modal').on('click', '.mhc-step-btn', async function (e) {
        e.preventDefault();
        const targetStep = $(this).attr('data-step');
        if (!targetStep || !unlockedSteps[targetStep]) return;
        if (targetStep === currentAdventureStep) return;
        await setAdventureStep(targetStep);
    });

    // Canon toggle active/disabled buttons
    $('#mhc_concierge_modal').on('click', '.mhc-canon-toggle-btn', function (e) {
        e.stopPropagation();
        const comment = $(this).attr('data-comment');
        if (!comment) return;
        const all = getStagedCanonEntries();
        const target = all.find(ent => (ent.comment || `[${ent.kind}] ${ent.name}`) === comment || ent.name === comment);
        const newDisabled = !target?.disabled;
        toggleCanonEntryDisabled(comment, newDisabled);
        updateBlueprintDeck();
        saveDraft();
    });

    // Series Bible Category Filter Pills
    $('#mhc_concierge_modal').on('click', '.mhc-canon-filter-pill', function (e) {
        e.preventDefault();
        const filter = $(this).attr('data-filter') || 'all';
        activeCanonFilter = filter;
        $('#mhc_canon_filter_bar .mhc-canon-filter-pill').removeClass('active');
        $(this).addClass('active');

        if (filter === 'all') {
            $('#mhc_deck_canon_list .mhc-canon-group-header').show();
            $('#mhc_deck_canon_list .mhc-deck-item').show();
        } else {
            $('#mhc_deck_canon_list .mhc-canon-group-header').hide();
            $('#mhc_deck_canon_list .mhc-deck-item').each(function () {
                const itemKind = $(this).attr('data-kind');
                if (itemKind === filter) {
                    $(this).show();
                } else {
                    $(this).hide();
                }
            });
        }
    });

    // Attached source remove buttons
    $('#mhc_concierge_modal').on('click', '.mhc-source-remove-btn', function (e) {
        e.stopPropagation();
        if (isGenerating) return;
        const name = $(this).attr('data-name');
        if (!name) return;
        unstageCanonSource(name);
        attachedSources = attachedSources.filter(s => s.name !== name && s.cardName !== name);
        pendingAttachments = pendingAttachments.filter(a => !(
            a.sourceName === name ||
            a.name === name ||
            `${a.name} (Character Card)` === name
        ));
        renderAttachmentTray();
        evaluateStepUnlocks();
        updateBlueprintDeck();
        saveDraft();
        toastr?.info(`Removed source "${name}".`);
    });

    // Blueprint Deck quick-remove item buttons (CONC-028: NPC, Monster, Map, Faction, Axiom)
    $('#mhc_concierge_modal').on('click', '.mhc-deck-remove-item-btn', function (e) {
        e.stopPropagation();
        if (isGenerating) return;
        const kind = ($(this).attr('data-remove-kind') || '').trim().toLowerCase();
        const target = ($(this).attr('data-remove-target') || '').trim();
        if (!kind || !target || !activeDossier) return;
        const targetLower = target.toLowerCase();
        const matchesName = (rawName) => {
            if (!rawName) return false;
            const clean = (parseResolvedNameToken(rawName).cleanName || rawName).trim().toLowerCase();
            return clean === targetLower || String(rawName).trim().toLowerCase() === targetLower;
        };

        let removedLabel = '';
        if (kind === 'party' && Array.isArray(activeDossier.party)) {
            const before = activeDossier.party.length;
            activeDossier.party = activeDossier.party.filter(n => !matchesName(n.name));
            if (activeDossier.party.length < before) removedLabel = `Party Member "${target}"`;
        } else if (kind === 'npc' && Array.isArray(activeDossier.npcs)) {
            const before = activeDossier.npcs.length;
            activeDossier.npcs = activeDossier.npcs.filter(n => !matchesName(n.name));
            if (activeDossier.npcs.length < before) removedLabel = `NPC "${target}"`;
        } else if (kind === 'monster' && Array.isArray(activeDossier.monsters)) {
            const before = activeDossier.monsters.length;
            activeDossier.monsters = activeDossier.monsters.filter(m => !matchesName(m.name));
            if (activeDossier.monsters.length < before) removedLabel = `Adversary "${target}"`;
        } else if (kind === 'map' && Array.isArray(activeDossier.maps)) {
            const before = activeDossier.maps.length;
            activeDossier.maps = activeDossier.maps.filter(m => !matchesName(m.site || m.name));
            if (activeDossier.maps.length < before) removedLabel = `Location "${target}"`;
        } else if (kind === 'faction' && Array.isArray(activeDossier.factions)) {
            const before = activeDossier.factions.length;
            activeDossier.factions = activeDossier.factions.filter(f => !matchesName(f.name));
            if (activeDossier.factions.length < before) removedLabel = `Faction "${target}"`;
        } else if (kind === 'axiom' && Array.isArray(activeDossier.worldRules?.axioms)) {
            const before = activeDossier.worldRules.axioms.length;
            activeDossier.worldRules.axioms = activeDossier.worldRules.axioms.filter(ax => {
                const t = (ax.title || '').trim().toLowerCase();
                const id = (ax.id || '').trim().toLowerCase();
                return t !== targetLower && id !== targetLower;
            });
            if (activeDossier.worldRules.axioms.length < before) removedLabel = `World Rule "${target}"`;
        }

        if (removedLabel) {
            changelog.push(`Removed ${removedLabel}`);
            evaluateStepUnlocks();
            updateBlueprintDeck();
            saveDraft();
            toastr?.info(`Removed ${removedLabel} from Blueprint.`);
        }
    });

    // Move cast members between Starting Party and World NPCs
    $('#mhc_concierge_modal').on('click', '.mhc-deck-move-party-btn', function (e) {
        e.stopPropagation();
        if (isGenerating || !activeDossier) return;
        const dir = ($(this).attr('data-move-dir') || '').trim();
        const target = ($(this).attr('data-move-target') || '').trim();
        if (!dir || !target) return;

        const targetLower = target.toLowerCase();
        const matchesName = (rawName) => {
            if (!rawName) return false;
            const clean = (parseResolvedNameToken(rawName).cleanName || rawName).trim().toLowerCase();
            return clean === targetLower || String(rawName).trim().toLowerCase() === targetLower;
        };

        activeDossier.party = Array.isArray(activeDossier.party) ? activeDossier.party : [];
        activeDossier.npcs = Array.isArray(activeDossier.npcs) ? activeDossier.npcs : [];

        if (dir === 'to-party') {
            const idx = activeDossier.npcs.findIndex(n => matchesName(n.name));
            if (idx < 0) return;
            const [member] = activeDossier.npcs.splice(idx, 1);
            if (!activeDossier.party.some(p => matchesName(p.name))) {
                activeDossier.party.push(member);
            }
            changelog.push(`Moved "${target}" to Starting Party`);
        } else if (dir === 'to-npc') {
            const idx = activeDossier.party.findIndex(p => matchesName(p.name));
            if (idx < 0) return;
            const [member] = activeDossier.party.splice(idx, 1);
            if (!activeDossier.npcs.some(n => matchesName(n.name))) {
                activeDossier.npcs.push(member);
            }
            changelog.push(`Moved "${target}" to World NPCs`);
        } else {
            return;
        }

        evaluateStepUnlocks();
        updateBlueprintDeck();
        saveDraft();
    });

    // Ruleset Switch segmented buttons & interactive cards
    $('#mhc_concierge_modal').on('click', '.mhc-ruleset-card, .mhc-ruleset-btn', async function (e) {
        e.stopPropagation();
        if (isGenerating) return;
        const targetRuleset = $(this).attr('data-ruleset') || $(this).closest('[data-ruleset]').attr('data-ruleset');
        if (!targetRuleset || !systemRegistry.has(targetRuleset)) return;

        if (currentNavMode === 'new-adventure' && currentAdventureStep === 'adventure') {
            const rulesetConfirmed = Boolean(activeDossier?.meta?.rulesetConfirmed);
            if (!rulesetConfirmed) {
                setConciergeBusyState(true);
                try {
                    // Case A: First selection in Step 3
                    activeDossier.meta.ruleset = targetRuleset;
                    activeDossier.meta.rulesetConfirmed = true;
                    const adapter = systemRegistry.get(targetRuleset);
                    const defaultGenre = adapter.getDefaultGenre();
                    activeDossier.meta.systemKey = defaultGenre;
                    activeDossier.meta.systemLabel = adapter.getGenre(defaultGenre)?.label || defaultGenre;

                    // Re-initialize ruleset-specific config & protagonist defaults while preserving player-toggled dials
                    const defaultCfg = adapter.createEmptyConfig(defaultGenre);
                    const prevCfg = activeDossier.config || {};
                    const mergedCfg = { ...defaultCfg };
                    for (const key of userTouchedDials) {
                        if (prevCfg[key] !== undefined) mergedCfg[key] = prevCfg[key];
                    }
                    if (prevCfg.artStyle) mergedCfg.artStyle = prevCfg.artStyle;
                    activeDossier.config = mergedCfg;

                    const emptyProto = adapter.createEmptyProtagonist(defaultGenre);
                    activeDossier.protagonist = Object.assign(emptyProto, {
                        name: activeDossier.protagonist?.name || '',
                        concept: activeDossier.protagonist?.concept || '',
                        backstory: activeDossier.protagonist?.backstory || '',
                    });

                    // Reveal chat column & run Step 3 Ruleset Architect before initial Adventure pass
                    $('.mhc-chat-column').show();
                    stageChatHistories.adventure = [];
                    $('#mhc_chat_messages').empty().append(
                        '<div id="mhc_typing_indicator" class="mhc-bubble mhc-bubble-assistant"><i class="mhc-stage">⚙️ The Ruleset Architect is calibrating genre, stats &amp; archetypes...</i></div>'
                    );
                    const archResult = await runRulesetArchitect({
                        dossier: activeDossier,
                        canonEntries: getStagedCanonEntries(),
                        send: sendConciergeRequest,
                    });
                    applyRulesetArchitectResult(archResult);
                    $('#mhc_typing_indicator').remove();

                    updateBlueprintDeck();
                    evaluateStepUnlocks();
                    saveDraft();

                    await runStageAutoPass('adventure', 'Please draft our Episode 1 starting crisis, locations, adversaries, and supporting NPCs from our Canon for this ruleset.');
                } catch (err) {
                    console.error('[MultiHog Companion] Ruleset confirmation error:', err);
                    toastr?.error(`Failed to initialize ruleset: ${err.message}`);
                } finally {
                    setConciergeBusyState(false);
                }
                return;
            } else if (activeDossier.meta?.ruleset !== targetRuleset) {
                // Case B: Switching rulesets after selection
                const curAdapter = systemRegistry.get(activeDossier.meta?.ruleset || 'pbta');
                const nextAdapter = systemRegistry.get(targetRuleset);
                const oldLabel = `${curAdapter.label} (${curAdapter.diceEngine})`;
                const newLabel = `${nextAdapter.label} (${nextAdapter.diceEngine})`;

                const confirmed = await showConciergeConfirm({
                    icon: '🔄',
                    title: 'Switch Ruleset Engine?',
                    message: `Switch from ${oldLabel} to ${newLabel}?\n\n• You will lose: ruleset-specific monster stat blocks, character stats, and progression codex.\n• Preserved: World Canon, Maps, Starting Crisis, Agnostic Dials, and NPC/Adversary names & descriptions.`,
                    confirmLabel: '🔄 Switch & Rebuild',
                    confirmColor: '#2563eb',
                });

                if (!confirmed) return;

                setConciergeBusyState(true);
                try {
                    const bones = extractAgnosticAdventureBones(activeDossier);
                    const preservedMeta = {
                        title: activeDossier.meta?.title,
                        premise: activeDossier.meta?.premise,
                        focalLens: activeDossier.meta?.focalLens,
                        tone: activeDossier.meta?.tone,
                        framingComplete: true,
                        rulesetConfirmed: true,
                        stageNotes: JSON.parse(JSON.stringify(activeDossier.meta?.stageNotes || { framing: '', canon: '', adventure: '' })),
                    };
                    const preservedWorldRules = JSON.parse(JSON.stringify(activeDossier.worldRules || { axioms: [], customModule: null }));

                    activeDossier = createEmptyDossier(targetRuleset);
                    Object.assign(activeDossier.meta, preservedMeta);
                    activeDossier.worldRules = preservedWorldRules;
                    if (bones.agnosticConfig) Object.assign(activeDossier.config, bones.agnosticConfig);
                    if (bones.theKick) activeDossier.theKick = bones.theKick;
                    if (bones.maps) activeDossier.maps = bones.maps;
                    if (bones.npcs) activeDossier.npcs = bones.npcs;
                    if (bones.monsters) activeDossier.monsters = bones.monsters;
                    if (bones.factions) activeDossier.factions = bones.factions;

                    stageChatHistories.adventure = [];
                    stageChatHistories.character = [];
                    chatHistory = [];

                    $('#mhc_chat_messages').empty().append(
                        '<div id="mhc_typing_indicator" class="mhc-bubble mhc-bubble-assistant"><i class="mhc-stage">⚙️ The Ruleset Architect is calibrating genre, stats &amp; archetypes...</i></div>'
                    );
                    const archResult = await runRulesetArchitect({
                        dossier: activeDossier,
                        canonEntries: getStagedCanonEntries(),
                        send: sendConciergeRequest,
                    });
                    applyRulesetArchitectResult(archResult);
                    $('#mhc_typing_indicator').remove();

                    updateBlueprintDeck();
                    evaluateStepUnlocks();
                    saveDraft();

                    await runStageAutoPass('adventure', `Please restat and adapt the Episode 1 adventure for ${newLabel}.`, { agnosticBones: bones });
                } catch (err) {
                    console.error('[MultiHog Companion] Ruleset switch error:', err);
                    toastr?.error(`Failed to switch ruleset: ${err.message}`);
                } finally {
                    setConciergeBusyState(false);
                }
                return;
            }
        }

        switchRulesetMode(targetRuleset);
    });

    // [CATALOG: DOM-13] See LISTENERS.md — Re-run Step 3 Ruleset Architect from Blueprint Deck
    $('#mhc_concierge_modal').on('click', '#mhc_deck_tune_ruleset_btn', async function (e) {
        e.stopPropagation();
        if (isGenerating || !activeDossier?.meta?.rulesetConfirmed) return;
        const tweakNote = window.prompt(
            'Optional: Describe any genre, stat, archetype, or custom ruleset changes (leave blank to auto-calibrate from Canon):',
            ''
        );
        if (tweakNote === null) return; // User cancelled

        setConciergeBusyState(true);
        const stream = document.getElementById('mhc_chat_messages');
        const typingEl = document.createElement('div');
        typingEl.id = 'mhc_typing_indicator';
        typingEl.className = 'mhc-bubble mhc-bubble-assistant';
        typingEl.innerHTML = '<i class="mhc-stage">⚙️ The Ruleset Architect is recalibrating genre, stats &amp; archetypes...</i>';
        if (stream) {
            stream.appendChild(typingEl);
            stream.scrollTop = stream.scrollHeight;
        }
        try {
            const archResult = await runRulesetArchitect({
                dossier: activeDossier,
                canonEntries: getStagedCanonEntries(),
                send: sendConciergeRequest,
                tweakRequest: tweakNote.trim(),
            });
            applyRulesetArchitectResult(archResult);
            updateBlueprintDeck();
            saveDraft();
            toastr?.success(`Ruleset calibrated: ${archResult.systemLabel}`);
        } catch (err) {
            console.error('[MultiHog Companion] Manual Ruleset Architect run failed:', err);
            toastr?.error(`Ruleset Architect failed: ${err.message || err}`);
        } finally {
            typingEl.remove();
            setConciergeBusyState(false);
        }
    });

    // Ruleset Switch interaction on system badge click (CONC-015 / CONC-024: non-destructive in Session Zero & Living World)
    $('#mhc_header_system_badge').on('click', () => {
        if (isGenerating) return;
        if (currentNavMode === 'new-adventure') {
            if (currentAdventureStep === 'initial' || currentAdventureStep === 'canon') {
                return;
            }
            toastr?.info('Use the Step 3 Ruleset Engine selector or ⚙️ Tune Ruleset to change rulesets safely.');
            return;
        }
        if (currentNavMode === 'living-world') {
            toastr?.info('Active campaign ruleset is locked in Living World mode. Use 🍴 Fork as New Campaign to start a variant with another ruleset.');
            return;
        }
        const curRuleset = systemRegistry.detectRuleset(activeDossier);
        const list = systemRegistry.list();
        const curIdx = list.findIndex(a => a.id === curRuleset);
        const next = list[(curIdx + 1) % list.length];
        switchRulesetMode(next.id);
    });

    // Campaign Calibration Dial click interactions (manual cycling)
    const cyclePlaystyle = () => {
        activeDossier.config = activeDossier.config || {};
        const current = activeDossier.config.playstyle || 'cyoa_5';
        const cycle = { 'cyoa_5': 'cyoa_3', 'cyoa_3': 'freeform', 'freeform': 'cyoa_5' };
        activeDossier.config.playstyle = cycle[current] || 'cyoa_5';
        userTouchedDials.add('playstyle');
        changelog.push(`Toggled playstyle to ${activeDossier.config.playstyle}`);
        updateBlueprintDeck();
        saveDraft();
    };
    $('#mhc_deck_dial_playstyle').on('click', cyclePlaystyle);
    $('#mhc_dial_playstyle_btn').on('click', cyclePlaystyle);

    $('#mhc_dial_heroic_btn').on('click', () => {
        const isFae = activeDossier.meta?.ruleset === 'fae';
        if (!isFae) return;
        activeDossier.config = activeDossier.config || {};
        activeDossier.config.knobs = activeDossier.config.knobs || activeDossier.knobs || {};
        const curHeroic = Boolean(
            activeDossier.config.heroicTier ??
            activeDossier.config.heroic_tier ??
            activeDossier.config.knobs.heroic_tier
        );
        const nextHeroic = !curHeroic;
        activeDossier.config.heroicTier = nextHeroic;
        activeDossier.config.heroic_tier = nextHeroic;
        activeDossier.config.knobs.heroic_tier = nextHeroic;
        if (activeDossier.knobs) activeDossier.knobs.heroic_tier = nextHeroic;
        userTouchedDials.add('heroicTier');

        if (nextHeroic) {
            const systemKey = activeDossier.meta?.systemKey || 'osr_dungeon';
            const genreObj = FAE_GENRES[systemKey] || FAE_GENRES.osr_dungeon;
            if (!activeDossier.protagonist?.heroicDomain && !activeDossier.character?.heroic_domain) {
                const defaultDomain = genreObj?.defaultHeroicDomain || 'Spellblade [short-range blink and arcane ward-breaking]';
                if (activeDossier.protagonist) activeDossier.protagonist.heroicDomain = defaultDomain;
                if (activeDossier.character) activeDossier.character.heroic_domain = defaultDomain;
            }
        }
        changelog.push(`Toggled Heroic Tier to ${nextHeroic ? 'ON' : 'OFF'}`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_tempo_btn').on('click', () => {
        activeDossier.config = activeDossier.config || {};
        activeDossier.config.knobs = activeDossier.config.knobs || activeDossier.knobs || {};
        const curTempo = activeDossier.config.actionTempo || activeDossier.config.knobs.action_tempo || 'gritty_default';
        const cycle = {
            'action_serial': 'gritty_default',
            'gritty_default': 'slow_burn',
            'slow_burn': 'slice_of_life',
            'slice_of_life': 'action_serial'
        };
        const nextTempo = cycle[curTempo] || 'gritty_default';
        activeDossier.config.actionTempo = nextTempo;
        activeDossier.config.knobs.action_tempo = nextTempo;
        if (activeDossier.knobs) activeDossier.knobs.action_tempo = nextTempo;
        userTouchedDials.add('actionTempo');

        changelog.push(`Cycled Action Tempo to ${nextTempo}`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_harm_btn').on('click', () => {
        const isFae = activeDossier.meta?.ruleset === 'fae';
        if (isFae) {
            activeDossier.config = activeDossier.config || {};
            activeDossier.config.knobs = activeDossier.config.knobs || activeDossier.knobs || {};
            const curShift = activeDossier.config.knobs.base_attrition_shift ?? 0;
            const cycle = { 0: 1, 1: 2, 2: -1, '-1': 0 };
            const nextShift = cycle[curShift] ?? 0;
            activeDossier.config.knobs.base_attrition_shift = nextShift;
            if (activeDossier.knobs) activeDossier.knobs.base_attrition_shift = nextShift;
            userTouchedDials.add('knobs');
            changelog.push(`Toggled Base Attrition Shift to ${nextShift >= 0 ? '+' : ''}${nextShift}`);
            updateBlueprintDeck();
            saveDraft();
            return;
        }

        activeDossier.config = activeDossier.config || {};
        const current = activeDossier.config.harmMax || 5;
        const cycle = { 5: 3, 3: 4, 4: 6, 6: 5 };
        const nextHarm = cycle[current] || 5;
        activeDossier.config.harmMax = nextHarm;
        userTouchedDials.add('harmMax');
        if (activeDossier.protagonist) {
            activeDossier.protagonist.harm = activeDossier.protagonist.harm || {};
            if (typeof activeDossier.protagonist.harm === 'object') {
                activeDossier.protagonist.harm.max = nextHarm;
            } else {
                activeDossier.protagonist.harm = { current: 0, max: nextHarm };
            }
        }
        changelog.push(`Toggled Harm capacity to ${activeDossier.config.harmMax}`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_downed_btn').on('click', () => {
        const isFae = activeDossier.meta?.ruleset === 'fae';
        if (isFae) {
            activeDossier.config = activeDossier.config || {};
            activeDossier.config.knobs = activeDossier.config.knobs || activeDossier.knobs || {};
            const curFlee = activeDossier.config.knobs.flee_grace_toggle !== false;
            activeDossier.config.knobs.flee_grace_toggle = !curFlee;
            if (activeDossier.knobs) activeDossier.knobs.flee_grace_toggle = !curFlee;
            userTouchedDials.add('knobs');
            changelog.push(`Toggled Flee Grace to ${!curFlee ? 'ON' : 'OFF'}`);
            updateBlueprintDeck();
            saveDraft();
            return;
        }

        activeDossier.config = activeDossier.config || {};
        const presets = [
            { key: 'mortal_peril', label: 'Mortal Peril', rule: 'Mortal Peril (Last Breath / Dying)', statusToken: '(-) Incapacitated', cyoaStyle: 'crisis' },
            { key: 'burnout', label: 'Burnout / Faint', rule: 'Emotional & Physical Burnout (Faint or collapse, retreat to rest)', statusToken: '(-) Burnt Out', cyoaStyle: 'burnout' },
            { key: 'respawn', label: 'MMO Respawn', rule: 'MMO / Soul Respawn (Return to nearest shrine or graveyard)', statusToken: '(-) Ghost', cyoaStyle: 'respawn' },
            { key: 'knockout', label: 'Knockout / Capture', rule: 'Knocked Out / Captured (Subdued, unconscious, or taken prisoner)', statusToken: '(-) Unconscious', cyoaStyle: 'knockout' },
        ];
        const curRule = (activeDossier.config.maxHarmFate?.rule || '').toLowerCase();
        let curIdx = 0;
        if (/burnout|exhaust|faint|pass out/i.test(curRule)) curIdx = 1;
        else if (/respawn|graveyard|ghost|mmo|shrine/i.test(curRule)) curIdx = 2;
        else if (/unconscious|capture|knockout|arrest/i.test(curRule)) curIdx = 3;
        else curIdx = 0;

        const nextPreset = presets[(curIdx + 1) % presets.length];
        activeDossier.config.maxHarmFate = {
            rule: nextPreset.rule,
            statusToken: nextPreset.statusToken,
            cyoaStyle: nextPreset.cyoaStyle,
        };
        userTouchedDials.add('maxHarmFate');
        changelog.push(`Toggled Max Harm fate to "${nextPreset.label}"`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_party_btn').on('click', () => {
        activeDossier.config = activeDossier.config || {};
        const defaultParty = activeDossier?.meta?.ruleset === 'pbta' ? 'squad' : 'solo';
        const current = activeDossier.config.partyMode || defaultParty;
        const cycle = { 'squad': 'solo', 'solo': 'duo', 'duo': 'squad' };
        activeDossier.config.partyMode = cycle[current] || defaultParty;
        userTouchedDials.add('partyMode');
        changelog.push(`Toggled party mode to ${activeDossier.config.partyMode}`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_emojis_btn').on('click', () => {
        activeDossier.config = activeDossier.config || {};
        activeDossier.config.cyoaEmojis = activeDossier.config.cyoaEmojis === false ? true : false;
        userTouchedDials.add('cyoaEmojis');
        changelog.push(`Toggled choice emojis to ${activeDossier.config.cyoaEmojis ? 'On' : 'Off'}`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_random_events_btn').on('click', () => {
        activeDossier.config = activeDossier.config || {};
        activeDossier.config.randomEvents = activeDossier.config.randomEvents === false ? true : false;
        userTouchedDials.add('randomEvents');
        changelog.push(`Toggled Random Events to ${activeDossier.config.randomEvents ? 'On' : 'Off'}`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_sim_depth_btn').on('click', () => {
        activeDossier.config = activeDossier.config || {};
        const current = activeDossier.config.simulationDepth || 'active_fronts';
        const cycle = { 'active_fronts': 'living_world', 'living_world': 'static', 'static': 'active_fronts' };
        activeDossier.config.simulationDepth = cycle[current] || 'active_fronts';
        userTouchedDials.add('simulationDepth');
        const label = activeDossier.config.simulationDepth === 'static' ? 'Static Solo' : activeDossier.config.simulationDepth === 'living_world' ? 'Living World' : 'Active Fronts';
        changelog.push(`Toggled simulation depth to ${label}`);
        updateBlueprintDeck();
        saveDraft();
    });

    $('#mhc_dial_relationships_btn').on('click', () => {
        activeDossier.config = activeDossier.config || {};
        activeDossier.config.relationships = activeDossier.config.relationships === false ? true : false;
        userTouchedDials.add('relationships');
        changelog.push(`Toggled NPC relationships to ${activeDossier.config.relationships ? 'On' : 'Off'}`);
        updateBlueprintDeck();
        saveDraft();
    });

    // NPC relationship slider adjustments
    $('#mhc_concierge_modal').on('input change', '.mhc-npc-rel-slider', function (e) {
        e.stopPropagation();
        const rawName = decodeURIComponent($(this).data('npc') || '');
        const axis = $(this).data('axis');
        const val = parseInt($(this).val(), 10) || 0;
        const sign = val >= 0 ? '+' : '';

        if (!activeDossier?.npcs) return;
        const npc = activeDossier.npcs.find(n => {
            if (!n.name) return false;
            const clean = parseResolvedNameToken(n.name).cleanName.toLowerCase();
            const raw = n.name.toLowerCase();
            const target = rawName.toLowerCase();
            return clean === target || raw === target;
        });
        if (npc) {
            npc[axis] = val;
            const container = $(this).closest('.mhc-npc-rel-controls');
            if (axis === 'friendship') {
                container.find('.mhc-rel-val-friendship').text(`${sign}${val}`);
            } else if (axis === 'affection') {
                container.find('.mhc-rel-val-affection').text(`${sign}${val}`);
            }
        }
        if (e.type === 'change') {
            saveDraft();
        }
    });

    $('#mhc_concierge_modal').on('click', '.mhc-npc-rel-controls', function (e) {
        e.stopPropagation();
    });

    // Collapsible blueprint items (NPCs, Monsters, Maps)
    $('#mhc_concierge_modal').on('click', '.mhc-deck-item.collapsible .mhc-deck-item-header', function () {
        const item = $(this).closest('.mhc-deck-item');
        const detail = item.find('.mhc-deck-item-detail');
        item.toggleClass('open');
        detail.slideToggle(140);
    });

    // Tab buttons (strictly scoped to Concierge Modal tabs)
    $('#mhc_concierge_modal').on('click', '.mhc-dossier-tabs .mhc-tab-btn', function (e) {
        e.preventDefault();
        const tab = $(this).attr('data-tab');
        if (tab) {
            setConciergeTab(tab);
        }
    });

    // In-drawer Progression Codex shortcut button on protagonist card
    $('#mhc_concierge_modal').on('click', '#mhc_open_codex_tab_btn', function (e) {
        e.preventDefault();
        setConciergeTab('progression');
    });

    // Header Mode Switcher (.mhc-mode-nav-btn)
    let _isNavigatingMode = false;
    $('#mhc_concierge_modal').on('click', '.mhc-mode-nav-btn', async function (e) {
        e.preventDefault();
        if (_isNavigatingMode) return;
        _isNavigatingMode = true;
        try {
            const mode = $(this).attr('data-nav-mode');
            if (mode === 'character') {
                saveDraft();
                try {
                    if (typeof sessionStorage !== 'undefined') {
                        sessionStorage.setItem('mhc_last_concierge_desk', 'character');
                    }
                } catch (_) {}
                $('#mhc_concierge_modal').fadeOut(150);
                const { launchLevelUpOrRespecDesk } = await import('./index.js');
                await launchLevelUpOrRespecDesk({ isRespec: true });
            } else if (mode === 'living-world' || mode === 'new-adventure') {
                await switchToTrack(mode);
            }
        } finally {
            setTimeout(() => { _isNavigatingMode = false; }, 300);
        }
    });

    // Reopen in Concierge (keeps original title & rehydrates Canon)
    $('#mhc_reopen_in_concierge_btn').on('click', async () => {
        if (isGenerating) return;
        await reopenActiveCampaignInConcierge();
    });

    // Reopen Last Finalized Snapshot
    $('#mhc_reopen_last_finalized_btn').on('click', async () => {
        if (isGenerating) return;
        await reopenLastFinalizedCampaign();
    });

    // Fork as New Campaign (clones Living World into Session Zero Sandbox)
    $('#mhc_fork_campaign_btn').on('click', async () => {
        if (isGenerating) return;
        await forkActiveCampaignToSessionZero();
    });

    // Copy Markdown
    $('#mhc_copy_markdown_btn').on('click', () => {
        const text = $('#mhc_raw_markdown_text').val();
        navigator.clipboard.writeText(text).then(() => {
            toastr?.success('Campaign Dossier copied to clipboard!');
        });
    });

    // Save Draft
    $('#mhc_save_draft_btn').on('click', () => {
        saveDraft();
        toastr?.success('Draft saved successfully!');
    });

    // Export Dossier
    $('#mhc_export_dossier_btn').on('click', () => {
        const text = serializeDossierToMarkdown(activeDossier);
        const filename = `${(activeDossier.meta?.title || 'pbta_campaign').toLowerCase().replace(/[^a-z0-9]+/g, '_')}_dossier.md`;
        const blob = new Blob([text], { type: 'text/markdown' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    });

    // Reset Session
    $('#mhc_reset_session_btn').on('click', async (e) => {
        const hasProgress = (Array.isArray(chatHistory) && chatHistory.length > 0) || !isDossierEmptyOrUntouched(activeDossier);
        if (hasProgress && !e?.shiftKey) {
            const ok = await showConciergeConfirm({
                icon: '↺',
                title: 'Reset Session Zero?',
                message: 'Reset current Session Zero and start fresh? All unlaunched progress will be lost.',
                confirmLabel: '↺ Reset Session',
                confirmColor: '#dc2626',
            });
            if (!ok) return;
        }
        resetConciergeState({ showGreeting: true });
        toastr?.info('Session Zero reset to fresh start.', 'Reset');
    });

    // Helper to execute campaign launch with progress overlay
    async function executeCampaignLaunch({ wipeOldTitle = null } = {}) {
        const overlay = $('#mhc_launch_progress_overlay');
        const label = $('#mhc_launch_progress_label');
        const bar = $('#mhc_launch_progress_bar');

        const launchedRulesetKey = systemRegistry.detectRuleset(activeDossier);
        const launchedRulesetLabel = systemRegistry.get(launchedRulesetKey)?.label || (launchedRulesetKey === 'fae' ? 'FAE' : (launchedRulesetKey === 'pbta' ? 'PbtA' : 'D&D 5e'));

        setConciergeBusyState(true);
        overlay.show();
        const progressCb = (msg, pct) => {
            label.text(msg);
            bar.css('width', `${pct}%`);
        };

        const starterCheckbox = /** @type {HTMLInputElement|null} */ (document.getElementById('mhc_send_starter_msg_checkbox'));
        const sendStarterMessage = starterCheckbox ? Boolean(starterCheckbox.checked) : true;

        try {
            const res = await launchPbtaCampaign(activeDossier, progressCb, { wipeOldTitle, sendStarterMessage });
            if (res.success) {
                conciergeStore.saveLastFinalizedSnapshot({
                    dossier: activeDossier,
                    stagedCanonEntries: getStagedCanonEntries(),
                    attachedSources,
                    lastSyncedSnapshots,
                });
                resetConciergeState({ showGreeting: true });
                updateReopenLastButtonVisibility();
                $('#mhc_concierge_modal').fadeOut(250);
                const launchToast = sendStarterMessage
                    ? `${launchedRulesetLabel} Campaign ready! The game is now beginning.`
                    : `${launchedRulesetLabel} Campaign ready! Type your first action in chat to begin.`;
                toastr?.success(launchToast, 'Adventure Launched');
            } else {
                toastr?.error(`Launch error: ${res.message}`, 'Launch Failed');
            }
        } catch (err) {
            console.error('[MultiHog Companion] Launch execution error:', err);
            toastr?.error(`Launch error: ${err.message || err}`, 'Launch Failed');
        } finally {
            overlay.hide();
            setConciergeBusyState(false);
        }
    }

    // Helper to display adventure name conflict dialog
    function showAdventureConflictDialog(title, existingNames) {
        const conflictOverlay = $('#mhc_launch_conflict_overlay');
        const titleLabel = $('#mhc_conflict_adventure_title');
        const renameInput = $('#mhc_conflict_rename_input');
        const renameBtn = $('#mhc_conflict_rename_btn');
        const wipeBtn = $('#mhc_conflict_wipe_btn');
        const cancelBtn = $('#mhc_conflict_cancel_btn');
        const feedback = $('#mhc_conflict_rename_feedback');

        const nextVersion = findNextAdventureVersionName(title, existingNames);
        titleLabel.text(`"${title}"`);
        renameInput.val(nextVersion);
        feedback.hide().text('');
        renameBtn.prop('disabled', false).css('opacity', '1');

        function validateRenameInput() {
            const val = renameInput.val().trim();
            if (!val) {
                feedback.text('Please enter an adventure name.').show();
                renameBtn.prop('disabled', true).css('opacity', '0.5');
                return false;
            }
            if (checkAdventureNameExists(val, existingNames)) {
                feedback.text(`An adventure named "${val}" also already exists.`).show();
                renameBtn.prop('disabled', true).css('opacity', '0.5');
                return false;
            }
            feedback.hide().text('');
            renameBtn.prop('disabled', false).css('opacity', '1');
            return true;
        }

        renameInput.off('input').on('input', validateRenameInput);

        wipeBtn.off('click').on('click', async () => {
            conflictOverlay.hide();
            await executeCampaignLaunch({ wipeOldTitle: title });
        });

        renameBtn.off('click').on('click', async () => {
            if (!validateRenameInput()) return;
            const newTitle = renameInput.val().trim();
            conflictOverlay.hide();
            activeDossier.meta.title = newTitle;
            updateBlueprintDeck();
            saveDraft();
            await executeCampaignLaunch();
        });

        cancelBtn.off('click').on('click', () => {
            conflictOverlay.hide();
        });

        conflictOverlay.fadeIn(150);
    }

    // Finalize & Launch Campaign
    $('#mhc_launch_campaign_btn').on('click', async () => {
        if (isGenerating) return;
        if (currentNavMode === 'new-adventure' && (!unlockedSteps.character || !activeDossier?.protagonist?.name?.trim())) {
            toastr?.warning?.('Complete Step 4 (Character) with a named protagonist before launching.');
            return;
        }
        const castEmpty = !(activeDossier?.npcs?.length) && !(activeDossier?.monsters?.length);
        if (castEmpty) {
            const launchOk = await showConciergeConfirm({
                icon: '🚀',
                title: 'Launch Without Staged Cast?',
                message: 'No NPCs or monsters have been staged for this campaign. Launch anyway?\n\n(Tip: ask the Concierge to propose a cast based on your outline.)',
                confirmLabel: '🚀 Launch Anyway',
                confirmColor: '#2563eb',
            });
            if (!launchOk) return;
        }

        const candidateTitle = (activeDossier?.meta?.title || '').trim();
        if (candidateTitle) {
            try {
                const existingNames = await getExistingAdventureNames();
                if (checkAdventureNameExists(candidateTitle, existingNames)) {
                    showAdventureConflictDialog(candidateTitle, existingNames);
                    return;
                }
            } catch (err) {
                console.warn('[MultiHog Companion] Pre-flight conflict check encountered error:', err);
            }
        }

        await executeCampaignLaunch();
    });

    // Sync Active Campaign (in-place update without resetting chat or wiping Session Zero draft)
    $('#mhc_sync_active_campaign_btn').on('click', async () => {
        if (isGenerating) return;
        const overlay = $('#mhc_launch_progress_overlay');
        const label = $('#mhc_launch_progress_label');
        const bar = $('#mhc_launch_progress_bar');

        setConciergeBusyState(true);
        try {
            const activeRunning = await loadActiveCampaignDossier();
            if (!activeRunning) {
                const activeAdapter = systemRegistry.get(systemRegistry.detectRuleset(activeDossier));
                toastr?.error(`No active ${activeAdapter.label} campaign found in this chat to synchronize with.`, 'Sync Blocked');
                return;
            }

            overlay.show();
            const progressCb = (msg, pct) => {
                label.text(msg);
                bar.css('width', `${pct}%`);
            };

            const res = await syncPbtaCampaignUpdates(activeDossier, progressCb);
            if (res.success) {
                conciergeStore.snapshotToLivingWorld({ dossier: activeDossier, chatHistory });
                $('#mhc_concierge_modal').fadeOut(250);
                toastr?.success(res.message, 'Campaign Synchronized');
            } else {
                toastr?.error(`Sync error: ${res.message}`, 'Sync Failed');
            }
        } catch (err) {
            console.error('[MultiHog Companion] Active campaign sync error:', err);
            toastr?.error(`Sync error: ${err.message || err}`, 'Sync Failed');
        } finally {
            overlay.hide();
            setConciergeBusyState(false);
        }
    });

    // Copy Antigravity Debug Trace
    $('#mhc_concierge_modal').on('click', '.mhc-copy-debug-trace-btn', function () {
        const trace = window._mhcLastBuilderTransaction || window._lastConciergeBuilderDiagnostic;
        if (!trace) {
            toastr?.warning('No diagnostic trace found.');
            return;
        }
        const md = formatDiagnosticTrace(trace);
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(md).then(() => {
                toastr?.success('Copied Antigravity debug trace to clipboard!');
            }).catch(() => {
                prompt('Copy Antigravity debug trace:', md);
            });
        } else {
            prompt('Copy Antigravity debug trace:', md);
        }
    });
}



/**
 * Format a builder transaction as a rich Markdown diagnostic trace for Antigravity or bug reporting.
 * @param {object} [tx]
 * @returns {string}
 */
export function formatDiagnosticTrace(tx = (window._mhcLastBuilderTransaction || window._lastConciergeBuilderDiagnostic)) {
    return formatDiagnosticTraceParser(tx);
}

/**
 * Renders the latest Builder transaction state into the in-modal debug inspector.
 * @param {object} [tx]
 */
export function renderDebugInspectorView(tx = (window._mhcLastBuilderTransaction || window._lastConciergeBuilderDiagnostic)) {
    return renderDebugInspectorDom(tx, { activeDossier });
}

/**
 * Open the PbtA Concierge modal window.
 */
export async function openConciergeModal({ ruleset = null, genreKey = null, navMode = null } = {}) {
    await ensureModalMounted();
    bindModalEvents();
    updateConnectionDropdowns();
    populateInspirationDropdowns();

    // Check for existing draft or initialize greeting
    const draftResult = ruleset ? loadValidatedDraft(ruleset) : loadValidatedDraft();

    if (draftResult?.corrupted) {
        // Corrupted or incomplete draft in storage: discard and reset cleanly
        resetConciergeState({ showGreeting: true, ruleset, genreKey });
        toastr?.info('Previous uncompleted draft could not be fully loaded and was reset to a fresh Session Zero.', 'Session Zero');
    } else if (draftResult?.draft) {
        // Valid draft found: restore it into sessionZeroTrack
        const { draft } = draftResult;
        conciergeStore.applyDraftToSessionZero(draft);

        if (!chatHistory.length) {
            restoreSessionZeroTrack();
            renderChatHistoryFromState();
            evaluateStepUnlocks();
            toastr?.info('Resumed previous Session Zero draft in progress.', 'Session Zero');
        }
    } else {
        // No draft exists in storage
        if (chatHistory.length > 0) {
            resetConciergeState({ showGreeting: true, ruleset, genreKey });
        } else if (!sessionZeroTrack.chatHistory?.length && !$('#mhc_chat_messages').children().length) {
            resetConciergeState({ showGreeting: true, ruleset, genreKey });
        }
    }

    // Refresh active chat context indicators and sync button visibility
    await refreshConciergeActiveContext();

    const targetMode = navMode || (lastActiveConciergeMode === 'living-world' ? 'living-world' : 'new-adventure');
    let switched = false;
    if (targetMode === 'living-world') {
        switched = await switchToTrack('living-world');
    }
    if (!switched) {
        await switchToTrack('new-adventure');
    }

    if (currentNavMode === 'new-adventure' && currentAdventureStep && currentAdventureStep !== 'initial') {
        await setAdventureStep(currentAdventureStep, { skipCanonBuild: true, skipHarmonization: true, force: true });
    }

    updateBlueprintDeck();
    updateReopenLastButtonVisibility();
    renderDebugInspectorView();
    const activeTab = $('#mhc_concierge_modal .mhc-dossier-tabs .mhc-tab-btn.active').attr('data-tab') || 'cards';
    setConciergeTab(activeTab);
    updateSendButtonState();
    $('#mhc_concierge_modal').fadeIn(200);
}
