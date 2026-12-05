/**
 * tests/schema-migrations.test.js — MultiHog Companion
 *
 * Verifies explicit v1 schema versioning, one-shot `v0 (undefined) -> v1`
 * migrations, write-back on load, and O(1) fast-path inactivity once upgraded.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CURRENT_DOSSIER_SCHEMA_VERSION,
    CURRENT_DRAFT_SCHEMA_VERSION,
    CURRENT_CARTRIDGE_SCHEMA_VERSION,
    CURRENT_CANON_BOOK_SCHEMA_VERSION,
    migrateDossier,
    migrateDraftEnvelope,
    migrateCartridgeRecord,
    migrateCanonBook,
    migratePartitionLegacyKeys,
} from '../schema-migrations.js';
import {
    createEmptyDossier,
    healAndNormalizeDossier,
    serializeDossierToMarkdown,
    parseMarkdownToDossier,
} from '../concierge-parser.js';
import { loadValidatedDraft, getDraftStorageKey } from '../concierge-ui.js';
import { readStagedCanonFromBook, writeStagedCanon, clearStagedCanon, setStagedCanonEntries } from '../concierge-canon.js';
import '../concierge-system-pbta.js';
import '../concierge-system-fae.js';

function setupMockLocalStorage() {
    const store = new Map();
    globalThis.localStorage = {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); },
        clear() { store.clear(); },
    };
    return store;
}

test('1. Dossier v0 -> v1 folds FAE character, snake_case heroic keys, prefixes, conciergeCreated, party, and maxHarmFate', () => {
    const v0Dossier = {
        meta: {
            title: 'Arkham Nights',
            ruleset: 'fae',
            systemKey: 'cosmic_horror',
            systemLabel: 'FAE: Cosmic Horror',
            premise: 'Eldritch fog blankets the harbor.',
        },
        heroic_tier: true,
        protagonist: {
            name: '',
            heroic_domain: 'Shadow & Occult',
        },
        character: {
            name: 'Evelyn Ward',
            archetype: 'Occultist',
            heroic_domain: 'Ignored Fallback',
            positive_tags: ['Silver Lantern'],
            negative_tags: ['Shaken'],
        },
        config: {
            heroic_tier: true,
            knobs: {},
            maxHarmFate: 'Last Breath | Status Token: Dying',
        },
    };

    const res = migrateDossier(v0Dossier);
    assert.equal(res.migrated, true);
    assert.equal(res.fromVersion, 0);
    assert.equal(res.toVersion, CURRENT_DOSSIER_SCHEMA_VERSION);

    assert.equal(v0Dossier.meta.schemaVersion, 1);
    assert.equal(v0Dossier.meta.systemLabel, 'Cosmic Horror');
    assert.equal(v0Dossier.meta.conciergeCreated, true);
    assert.equal(v0Dossier.character, undefined);
    assert.equal(v0Dossier.protagonist.name, 'Evelyn Ward');
    assert.equal(v0Dossier.protagonist.archetype, 'Occultist');
    assert.equal(v0Dossier.protagonist.heroicDomain, 'Shadow & Occult');
    assert.equal('heroic_domain' in v0Dossier.protagonist, false);
    assert.deepEqual(v0Dossier.protagonist.positiveTags, ['Silver Lantern']);
    assert.deepEqual(v0Dossier.protagonist.negativeTags, ['Shaken']);
    assert.equal(v0Dossier.config.heroicTier, true);
    assert.equal(v0Dossier.config.knobs.heroic_tier, true);
    assert.equal('heroic_tier' in v0Dossier.config, false);
    assert.equal('heroic_tier' in v0Dossier, false);
    assert.deepEqual(v0Dossier.party, []);
    assert.deepEqual(v0Dossier.config.maxHarmFate, {
        rule: 'Last Breath',
        statusToken: '(-) Dying',
        cyoaStyle: 'crisis',
    });
});

test('2. Dossier v0 -> v1 does NOT infer conciergeCreated for stubs or untouched dossiers', () => {
    const stubDossier = {
        meta: {
            title: 'Auto Stub',
            isStub: true,
            premise: 'Some text',
        },
        protagonist: { name: 'Bob' },
    };
    migrateDossier(stubDossier);
    assert.equal(stubDossier.meta.schemaVersion, 1);
    assert.equal(stubDossier.meta.conciergeCreated, undefined);

    const untouchedDossier = {
        meta: { title: 'Untitled PbtA Campaign', premise: '' },
        protagonist: { name: '' },
    };
    migrateDossier(untouchedDossier);
    assert.equal(untouchedDossier.meta.schemaVersion, 1);
    assert.equal(untouchedDossier.meta.conciergeCreated, undefined);
});

test('3. Dossier v1 fast-path is completely inactive on already-versioned data', () => {
    const v1Dossier = createEmptyDossier('fae', 'cosmic_horror');
    assert.equal(v1Dossier.meta.schemaVersion, CURRENT_DOSSIER_SCHEMA_VERSION);
    // Sentinel: if v0->v1 ran, it would strip `FAE:` and delete `character`
    v1Dossier.meta.systemLabel = 'FAE: Sentinel';

    const res = migrateDossier(v1Dossier);
    assert.equal(res.migrated, false);
    assert.equal(res.fromVersion, 1);
    assert.equal(res.toVersion, 1);
    assert.equal(v1Dossier.meta.systemLabel, 'FAE: Sentinel');
});

test('4. Draft envelope v0 -> v1 cleanses legacy greetings and loadValidatedDraft writes back v1 once', () => {
    setupMockLocalStorage();
    const key = getDraftStorageKey('pbta');
    const v0Dossier = createEmptyDossier('pbta', 'fantasy');
    delete v0Dossier.meta.schemaVersion;
    v0Dossier.meta.title = 'Ironvale';
    v0Dossier.protagonist.name = 'Kael';

    const v0Draft = {
        dossier: v0Dossier,
        chatHistory: [
            { role: 'assistant', content: "Welcome! I'm your PbtA Concierge. Let's begin." },
            { role: 'user', content: 'Let us play fantasy.' },
        ],
        stageChatHistories: {
            initial: [{ role: 'assistant', content: "Hi, I'm your Session Zero Concierge!" }],
        },
        timestamp: 12345,
    };

    localStorage.setItem(key, JSON.stringify(v0Draft));
    const firstLoad = loadValidatedDraft('pbta');
    assert.ok(firstLoad?.draft);
    assert.equal(firstLoad.draft.schemaVersion, CURRENT_DRAFT_SCHEMA_VERSION);
    assert.equal(firstLoad.draft.dossier.meta.schemaVersion, CURRENT_DOSSIER_SCHEMA_VERSION);
    assert.equal(firstLoad.draft.chatHistory[0].content, "Welcome! I'm your Concierge. Let's begin.");
    assert.equal(firstLoad.draft.stageChatHistories.initial[0].content, "Hi, I'm your Concierge!");

    // Verify write-back persisted v1 to localStorage
    const persisted = JSON.parse(localStorage.getItem(key));
    assert.equal(persisted.schemaVersion, 1);
    assert.equal(persisted.dossier.meta.schemaVersion, 1);

    // Second migration pass must be a no-op
    const secondRes = migrateDraftEnvelope(persisted);
    assert.equal(secondRes.migrated, false);
});

test('5. Cartridge record and partition legacy keys migrate v0 -> v1 and short-circuit on v1', () => {
    const record = {
        cartridgeId: 'pbta',
        systemLabel: 'PbtA: Dungeon World',
        dossier: {
            meta: { title: 'Deep Delve', systemLabel: 'PbtA: Dungeon World', premise: 'Into the vault.' },
            protagonist: { name: 'Thane' },
        },
    };
    const res1 = migrateCartridgeRecord(record);
    assert.equal(res1.migrated, true);
    assert.equal(record.schemaVersion, CURRENT_CARTRIDGE_SCHEMA_VERSION);
    assert.equal(record.systemLabel, 'Dungeon World');
    assert.equal(record.dossier.meta.schemaVersion, 1);
    assert.equal(record.dossier.meta.conciergeCreated, true);

    const res2 = migrateCartridgeRecord(record);
    assert.equal(res2.migrated, false);

    const part = { campaignDossier: record.dossier };
    assert.equal(migratePartitionLegacyKeys(part), true);
    assert.equal(part.companionDossier, record.dossier);
    assert.equal('campaignDossier' in part, false);
    assert.equal(migratePartitionLegacyKeys(part), false);
});

test('6. Canon lorebook v0 -> v1 wraps [CORE], backfills extensions, isolates disabled keys, and writes back once', async () => {
    const v0Book = {
        name: 'Test_Canon',
        entries: {
            0: {
                uid: 0,
                comment: 'Elder Oak',
                content: 'An ancient tree at the center of the woods.',
                key: ['elder oak', 'ancient tree'],
                disable: false,
            },
            1: {
                uid: 1,
                comment: 'Redacted Secret',
                content: 'Do not leak this.',
                key: ['secret', 'leak'],
                disable: true,
            },
        },
    };

    const editCalls = [];
    const fetchImpl = async (url, opts) => {
        if (url === '/api/worldinfo/get') {
            return { ok: true, json: async () => v0Book };
        }
        if (url === '/api/worldinfo/edit') {
            editCalls.push(JSON.parse(opts.body));
            return { ok: true, json: async () => ({}) };
        }
        throw new Error(`Unexpected URL: ${url}`);
    };

    const staged = await readStagedCanonFromBook('Test', { fetchImpl });
    assert.equal(staged.length, 2);
    assert.equal(editCalls.length, 1, 'v0 Canon book must trigger exactly one write-back edit');
    assert.equal(v0Book.extensions.mhcCanonVersion, CURRENT_CANON_BOOK_SCHEMA_VERSION);
    assert.match(v0Book.entries[0].content, /^\[CORE\]/);
    assert.deepEqual(v0Book.entries[0].extensions.canonKeys, ['elder oak', 'ancient tree']);
    assert.deepEqual(v0Book.entries[1].key, []);
    assert.equal(v0Book.entries[1].vectorized, false);
    assert.deepEqual(v0Book.entries[1].extensions.canonKeys, ['secret', 'leak']);

    // Second read on the now-v1 book must issue ZERO edit calls
    editCalls.length = 0;
    const stagedAgain = await readStagedCanonFromBook('Test', { fetchImpl });
    assert.equal(stagedAgain.length, 2);
    assert.equal(editCalls.length, 0, 'v1 Canon book must not trigger write-back');
    assert.equal(migrateCanonBook(v0Book).migrated, false);

    // writeStagedCanon must also stamp mhcCanonVersion = 1 on newly created books
    clearStagedCanon();
    setStagedCanonEntries([{ comment: 'New Lore', content: 'Fresh lore body', keys: ['fresh'], kind: 'LORE', importance: 'normal', disabled: false }]);
    const writeEdits = [];
    await writeStagedCanon('Fresh', {
        fetchImpl: async (url, opts) => {
            if (url === '/api/worldinfo/get') return { ok: false };
            if (url === '/api/worldinfo/edit') {
                writeEdits.push(JSON.parse(opts.body));
                return { ok: true };
            }
            return { ok: true };
        },
    });
    assert.equal(writeEdits.length, 1);
    assert.equal(writeEdits[0].data.extensions.mhcCanonVersion, 1);
    clearStagedCanon();
});

test('7. Markdown codec emits and reads schema marker, upgrading headerless legacy Markdown', () => {
    const dossier = createEmptyDossier('pbta', 'fantasy');
    dossier.meta.title = 'Silver Keep';
    dossier.meta.premise = 'A siege at wintertide.';
    dossier.protagonist.name = 'Alden';

    const md = serializeDossierToMarkdown(dossier);
    assert.match(md, /<!-- mhc-dossier-schema: 1 -->/);

    const parsed = parseMarkdownToDossier(md);
    assert.ok(parsed);
    assert.equal(parsed.meta.schemaVersion, 1);
    assert.equal(parsed.meta.title, 'Silver Keep');

    const legacyMd = md.replace(/\n<!-- mhc-dossier-schema: \d+ -->/, '');
    const parsedLegacy = parseMarkdownToDossier(legacyMd);
    assert.ok(parsedLegacy);
    assert.equal(parsedLegacy.meta.schemaVersion, 1);
    assert.equal(parsedLegacy.meta.conciergeCreated, true);
});
