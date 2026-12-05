/// <reference path="./types.d.ts" />
/**
 * schema-migrations.js — MultiHog Companion
 *
 * Explicit schema versioning and one-shot `v0 (undefined) -> v1` migration
 * pipeline for persisted MultiHog Companion formats:
 * - Campaign Dossier (`dossier.meta.schemaVersion`)
 * - Concierge Draft / Snapshot Envelope (`draft.schemaVersion`)
 * - Active Cartridge Record (`record.schemaVersion`)
 * - Canon World Info Book (`bookData.extensions.mhcCanonVersion`)
 *
 * Once an artifact is stamped at the current version, future reads hit an O(1)
 * fast-path (`migrated: false`) and historical migration code is completely inactive.
 */

export const CURRENT_DOSSIER_SCHEMA_VERSION = 1;
export const CURRENT_DRAFT_SCHEMA_VERSION = 1;
export const CURRENT_CARTRIDGE_SCHEMA_VERSION = 1;
export const CURRENT_CANON_BOOK_SCHEMA_VERSION = 1;

const LEGACY_GREETING_REGEX = /I'm your (?:PbtA|Session Zero)\s+Concierge/gi;
const LEGACY_SYSTEM_PREFIX_REGEX = /^(?:FAE|PbtA):\s*/i;

/**
 * Strips legacy `FAE:` / `PbtA:` prefixes from systemLabel strings (former MIG-08).
 * @param {string} label
 * @returns {string}
 */
function stripLegacySystemPrefix(label) {
    if (typeof label !== 'string') return label;
    return label.replace(LEGACY_SYSTEM_PREFIX_REGEX, '').trim();
}

/**
 * Cleanses legacy Session Zero / PbtA greeting strings in a chat message array (former MIG-01).
 * @param {Array} messages
 */
function cleanseLegacyGreetingsInMessages(messages) {
    if (!Array.isArray(messages)) return;
    for (const msg of messages) {
        if (msg && typeof msg === 'object' && msg.role === 'assistant' && typeof msg.content === 'string') {
            if (LEGACY_GREETING_REGEX.test(msg.content)) {
                LEGACY_GREETING_REGEX.lastIndex = 0;
                msg.content = msg.content.replace(LEGACY_GREETING_REGEX, "I'm your Concierge");
            }
            LEGACY_GREETING_REGEX.lastIndex = 0;
        }
    }
}

/**
 * Upgrades a v0 (unversioned) Campaign Dossier to v1 in place.
 * @param {object} dossier
 */
function migrateDossierV0ToV1(dossier) {
    dossier.meta = dossier.meta || {};

    // 1. Fold snake_case heroic keys on protagonist/config/dossier first so protagonist takes precedence over legacy character
    if (dossier.protagonist && typeof dossier.protagonist === 'object' && 'heroic_domain' in dossier.protagonist) {
        if (dossier.protagonist.heroicDomain === undefined || dossier.protagonist.heroicDomain === null || dossier.protagonist.heroicDomain === '') {
            dossier.protagonist.heroicDomain = dossier.protagonist.heroic_domain;
        }
        delete dossier.protagonist.heroic_domain;
    }
    if (dossier.config && typeof dossier.config === 'object' && 'heroic_tier' in dossier.config) {
        if (dossier.config.heroicTier === undefined) {
            dossier.config.heroicTier = Boolean(dossier.config.heroic_tier);
        }
        if (dossier.config.knobs && typeof dossier.config.knobs === 'object' && dossier.config.knobs.heroic_tier === undefined) {
            dossier.config.knobs.heroic_tier = Boolean(dossier.config.heroic_tier);
        }
        delete dossier.config.heroic_tier;
    }
    if ('heroic_tier' in dossier) {
        dossier.config = dossier.config || {};
        if (dossier.config.heroicTier === undefined) {
            dossier.config.heroicTier = Boolean(dossier.heroic_tier);
        }
        delete dossier.heroic_tier;
    }

    // 2. Fold legacy FAE `dossier.character` into `dossier.protagonist`
    if (dossier.character && typeof dossier.character === 'object') {
        dossier.protagonist = dossier.protagonist || {};
        if (!dossier.protagonist.name && dossier.character.name) {
            dossier.protagonist.name = dossier.character.name;
        }
        if (!dossier.protagonist.archetype && !dossier.protagonist.playbook && dossier.character.archetype) {
            dossier.protagonist.archetype = dossier.character.archetype;
        }
        if (
            (dossier.protagonist.heroicDomain === undefined || dossier.protagonist.heroicDomain === null || dossier.protagonist.heroicDomain === '') &&
            dossier.character.heroic_domain
        ) {
            dossier.protagonist.heroicDomain = dossier.character.heroic_domain;
        }
        if ((!Array.isArray(dossier.protagonist.positiveTags) || !dossier.protagonist.positiveTags.length) && Array.isArray(dossier.character.positive_tags)) {
            dossier.protagonist.positiveTags = [...dossier.character.positive_tags];
        }
        if ((!Array.isArray(dossier.protagonist.negativeTags) || !dossier.protagonist.negativeTags.length) && Array.isArray(dossier.character.negative_tags)) {
            dossier.protagonist.negativeTags = [...dossier.character.negative_tags];
        }
        delete dossier.character;
    }

    // 3. Strip legacy `FAE:` / `PbtA:` prefixes from meta.systemLabel
    if (typeof dossier.meta.systemLabel === 'string') {
        dossier.meta.systemLabel = stripLegacySystemPrefix(dossier.meta.systemLabel);
    }

    // 4. Infer meta.conciergeCreated = true for pre-flag non-stub Concierge dossiers
    if (
        dossier.meta.conciergeCreated === undefined &&
        dossier.meta.isStub !== true &&
        dossier.meta.autoScaffolded !== true
    ) {
        const hasGenuineContent = Boolean(
            (typeof dossier.meta.premise === 'string' && dossier.meta.premise.trim()) ||
            dossier.meta.framingComplete === true ||
            (typeof dossier.theKick?.crisis === 'string' && dossier.theKick.crisis.trim()) ||
            (typeof dossier.theKick?.openingPrompt === 'string' && dossier.theKick.openingPrompt.trim()) ||
            (Array.isArray(dossier.worldRules?.axioms) && dossier.worldRules.axioms.length > 0) ||
            (Array.isArray(dossier.npcs) && dossier.npcs.length > 0) ||
            (Array.isArray(dossier.monsters) && dossier.monsters.length > 0) ||
            (Array.isArray(dossier.factions) && dossier.factions.length > 0) ||
            (Array.isArray(dossier.maps) && dossier.maps.length > 0),
        );
        if (hasGenuineContent) {
            dossier.meta.conciergeCreated = true;
        }
    }

    // 5. Ensure explicit party array
    if (!Array.isArray(dossier.party)) {
        dossier.party = [];
    }

    // 6. Upgrade legacy string config.maxHarmFate to structured object
    if (typeof dossier.config?.maxHarmFate === 'string' && dossier.config.maxHarmFate.trim()) {
        const parts = dossier.config.maxHarmFate.trim().split('|');
        const rule = parts[0].trim();
        let statusToken = parts[1] ? parts[1].trim().replace(/^(?:status(?:\s*token)?\s*:?\s*)/i, '').trim() : '(-) Incapacitated';
        if (!statusToken.startsWith('(-)') && !statusToken.startsWith('(+)')) {
            statusToken = `(-) ${statusToken}`;
        }
        dossier.config.maxHarmFate = {
            rule,
            statusToken,
            cyoaStyle: /respawn|graveyard|shrine/i.test(rule)
                ? 'respawn'
                : (/burnout|exhaust|faint/i.test(rule) ? 'burnout' : 'crisis'),
        };
    }

    dossier.meta.schemaVersion = 1;
}

/**
 * Migrates a Campaign Dossier to CURRENT_DOSSIER_SCHEMA_VERSION.
 * Returns immediately without mutating if already at or above current version.
 *
 * @param {object} rawDossier
 * @returns {{ dossier: object, migrated: boolean, fromVersion: number, toVersion: number }}
 */
export function migrateDossier(rawDossier) {
    if (!rawDossier || typeof rawDossier !== 'object') {
        return { dossier: rawDossier, migrated: false, fromVersion: 0, toVersion: 0 };
    }
    const fromVersion = Number.isInteger(rawDossier.meta?.schemaVersion) ? rawDossier.meta.schemaVersion : 0;
    if (fromVersion >= CURRENT_DOSSIER_SCHEMA_VERSION) {
        return { dossier: rawDossier, migrated: false, fromVersion, toVersion: fromVersion };
    }

    let version = fromVersion;
    while (version < CURRENT_DOSSIER_SCHEMA_VERSION) {
        if (version === 0) {
            migrateDossierV0ToV1(rawDossier);
            version = 1;
        } else {
            version = CURRENT_DOSSIER_SCHEMA_VERSION;
        }
    }

    return {
        dossier: rawDossier,
        migrated: true,
        fromVersion,
        toVersion: CURRENT_DOSSIER_SCHEMA_VERSION,
    };
}

/**
 * Migrates a Concierge Draft / Snapshot envelope (and its inner dossier) to CURRENT_DRAFT_SCHEMA_VERSION.
 *
 * @param {object} rawDraft
 * @returns {{ draft: object, migrated: boolean, fromVersion: number, toVersion: number }}
 */
export function migrateDraftEnvelope(rawDraft) {
    if (!rawDraft || typeof rawDraft !== 'object') {
        return { draft: rawDraft, migrated: false, fromVersion: 0, toVersion: 0 };
    }

    const fromVersion = Number.isInteger(rawDraft.schemaVersion) ? rawDraft.schemaVersion : 0;
    const innerDossierVersion = rawDraft.dossier
        ? (Number.isInteger(rawDraft.dossier.meta?.schemaVersion) ? rawDraft.dossier.meta.schemaVersion : 0)
        : CURRENT_DOSSIER_SCHEMA_VERSION;

    if (fromVersion >= CURRENT_DRAFT_SCHEMA_VERSION && innerDossierVersion >= CURRENT_DOSSIER_SCHEMA_VERSION) {
        return { draft: rawDraft, migrated: false, fromVersion, toVersion: fromVersion };
    }

    let migrated = false;

    if (fromVersion < 1) {
        cleanseLegacyGreetingsInMessages(rawDraft.chatHistory);
        if (rawDraft.stageChatHistories && typeof rawDraft.stageChatHistories === 'object') {
            for (const list of Object.values(rawDraft.stageChatHistories)) {
                cleanseLegacyGreetingsInMessages(list);
            }
        }
        if (!Array.isArray(rawDraft.changelog)) rawDraft.changelog = [];
        if (!Array.isArray(rawDraft.stagedCanonEntries)) rawDraft.stagedCanonEntries = [];
        if (!Array.isArray(rawDraft.attachedSources)) rawDraft.attachedSources = [];
        if (!rawDraft.unlockedSteps || typeof rawDraft.unlockedSteps !== 'object') {
            rawDraft.unlockedSteps = { initial: true, canon: false, adventure: false, character: false };
        }
        if (!rawDraft.stageChatHistories || typeof rawDraft.stageChatHistories !== 'object') {
            rawDraft.stageChatHistories = { initial: [], canon: [], adventure: [], character: [] };
        }
        if (!rawDraft.lastSyncedSnapshots || typeof rawDraft.lastSyncedSnapshots !== 'object') {
            rawDraft.lastSyncedSnapshots = { framing: null, canon: null, adventure: null };
        }
        rawDraft.schemaVersion = CURRENT_DRAFT_SCHEMA_VERSION;
        migrated = true;
    }

    if (rawDraft.dossier && typeof rawDraft.dossier === 'object') {
        const innerRes = migrateDossier(rawDraft.dossier);
        if (innerRes.migrated) {
            migrated = true;
        }
    }

    return {
        draft: rawDraft,
        migrated,
        fromVersion,
        toVersion: CURRENT_DRAFT_SCHEMA_VERSION,
    };
}

/**
 * Migrates a CompanionActiveCartridge record (and its inner dossier) to CURRENT_CARTRIDGE_SCHEMA_VERSION.
 *
 * @param {object} rawRecord
 * @returns {{ record: object, migrated: boolean, fromVersion: number, toVersion: number }}
 */
export function migrateCartridgeRecord(rawRecord) {
    if (!rawRecord || typeof rawRecord !== 'object') {
        return { record: rawRecord, migrated: false, fromVersion: 0, toVersion: 0 };
    }

    const fromVersion = Number.isInteger(rawRecord.schemaVersion) ? rawRecord.schemaVersion : 0;
    const innerDossierVersion = rawRecord.dossier
        ? (Number.isInteger(rawRecord.dossier.meta?.schemaVersion) ? rawRecord.dossier.meta.schemaVersion : 0)
        : CURRENT_DOSSIER_SCHEMA_VERSION;

    if (fromVersion >= CURRENT_CARTRIDGE_SCHEMA_VERSION && innerDossierVersion >= CURRENT_DOSSIER_SCHEMA_VERSION) {
        return { record: rawRecord, migrated: false, fromVersion, toVersion: fromVersion };
    }

    let migrated = false;

    if (fromVersion < 1) {
        if (typeof rawRecord.systemLabel === 'string') {
            rawRecord.systemLabel = stripLegacySystemPrefix(rawRecord.systemLabel);
        }
        rawRecord.schemaVersion = CURRENT_CARTRIDGE_SCHEMA_VERSION;
        migrated = true;
    }

    if (rawRecord.dossier && typeof rawRecord.dossier === 'object') {
        const innerRes = migrateDossier(rawRecord.dossier);
        if (innerRes.migrated) {
            migrated = true;
        }
    }

    return {
        record: rawRecord,
        migrated,
        fromVersion,
        toVersion: CURRENT_CARTRIDGE_SCHEMA_VERSION,
    };
}

/**
 * Migrates a `{prefix}_Canon` World Info book payload to CURRENT_CANON_BOOK_SCHEMA_VERSION.
 * Wraps unwrapped entries in `[CORE]...[/CORE]`, backfills `extensions.{canon,canonKind,canonImportance,canonKeys}`,
 * isolates disabled entries (`key: []`, `vectorized: false`), and stamps `bookData.extensions.mhcCanonVersion = 1`.
 *
 * @param {object} rawBookData
 * @returns {{ bookData: object, migrated: boolean, fromVersion: number, toVersion: number }}
 */
export function migrateCanonBook(rawBookData) {
    if (!rawBookData || typeof rawBookData !== 'object') {
        return { bookData: rawBookData, migrated: false, fromVersion: 0, toVersion: 0 };
    }

    const fromVersion = Number.isInteger(rawBookData.extensions?.mhcCanonVersion)
        ? rawBookData.extensions.mhcCanonVersion
        : 0;

    if (fromVersion >= CURRENT_CANON_BOOK_SCHEMA_VERSION) {
        return { bookData: rawBookData, migrated: false, fromVersion, toVersion: fromVersion };
    }

    const rawEntries = rawBookData.entries;
    if (rawEntries && typeof rawEntries === 'object') {
        const entryList = Array.isArray(rawEntries) ? rawEntries : Object.values(rawEntries);
        for (const entry of entryList) {
            if (!entry || typeof entry !== 'object') continue;

            const rawContent = String(entry.content || '').trim();
            if (rawContent && !/\[CORE\][\s\S]*?\[\/CORE\]/i.test(rawContent)) {
                entry.content = `[CORE]\n${rawContent}\n[/CORE]`;
            }

            entry.extensions = { ...(entry.extensions || {}) };
            if (entry.extensions.canon === undefined) entry.extensions.canon = true;
            if (!entry.extensions.canonKind) entry.extensions.canonKind = 'LORE';
            if (!entry.extensions.canonImportance) entry.extensions.canonImportance = 'normal';

            if (!Array.isArray(entry.extensions.canonKeys) || !entry.extensions.canonKeys.length) {
                const rawKeys = Array.isArray(entry.key) ? entry.key : [];
                entry.extensions.canonKeys = [...new Set(rawKeys.map(k => String(k || '').trim()).filter(Boolean))];
            }

            if (Boolean(entry.disable)) {
                entry.key = [];
                entry.vectorized = false;
                entry.extensions.vectorized = false;
            } else if (entry.vectorized === undefined) {
                entry.vectorized = true;
                entry.extensions.vectorized = true;
            }
        }
    }

    rawBookData.extensions = {
        ...(rawBookData.extensions || {}),
        mhcCanonVersion: CURRENT_CANON_BOOK_SCHEMA_VERSION,
    };

    return {
        bookData: rawBookData,
        migrated: true,
        fromVersion,
        toVersion: CURRENT_CANON_BOOK_SCHEMA_VERSION,
    };
}

/**
 * One-shot promotion of legacy `part.campaignDossier` to `part.companionDossier` on chatStates partitions.
 * @param {object} part
 * @returns {boolean} True if partition was modified
 */
export function migratePartitionLegacyKeys(part) {
    if (!part || typeof part !== 'object') return false;
    if ('campaignDossier' in part) {
        if (!part.companionDossier && part.campaignDossier && typeof part.campaignDossier === 'object') {
            part.companionDossier = part.campaignDossier;
        }
        delete part.campaignDossier;
        return true;
    }
    return false;
}
