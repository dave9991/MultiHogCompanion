import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCanonBookToStagedEntries, readStagedCanonFromBook } from '../concierge-canon.js';
import { ConciergeStateStore, LAST_FINALIZED_SNAPSHOT_KEY } from '../concierge-state-store.js';
import { createEmptyDossier } from '../concierge-parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

describe('Concierge Reopen Finalized Campaign & Canon Rehydration (Option 3)', () => {
    it('parseCanonBookToStagedEntries unwraps [CORE] blocks and preserves keys, kind, importance, and disabled flags', () => {
        const bookData = {
            name: 'Dust_Tithe_Canon',
            entries: {
                0: {
                    uid: 0,
                    comment: 'FJA Water Charter',
                    content: '[CORE]\nWater rights are strictly rationed by the Frontier Judiciary.\n[/CORE]',
                    key: ['water charter', 'FJA'],
                    disable: false,
                    extensions: {
                        canon: true,
                        canonKind: 'RULE',
                        canonImportance: 'high',
                        canonKeys: ['water charter', 'FJA', 'rationing'],
                    },
                },
                1: {
                    uid: 1,
                    comment: 'Rust Syndicate',
                    content: 'Outlaw salvagers operating out of the dry lakebed.',
                    key: [],
                    disable: true,
                    extensions: {
                        canon: true,
                        canonKind: 'FACTION',
                        canonImportance: 'normal',
                        canonKeys: ['Rust Syndicate'],
                    },
                },
            },
        };

        const entries = parseCanonBookToStagedEntries(bookData);
        assert.strictEqual(entries.length, 2);
        assert.strictEqual(entries[0].comment, 'FJA Water Charter');
        assert.strictEqual(entries[0].content, 'Water rights are strictly rationed by the Frontier Judiciary.');
        assert.deepStrictEqual(entries[0].keys, ['water charter', 'FJA', 'rationing']);
        assert.strictEqual(entries[0].kind, 'RULE');
        assert.strictEqual(entries[0].importance, 'high');
        assert.strictEqual(entries[0].disabled, false);

        assert.strictEqual(entries[1].comment, 'Rust Syndicate');
        assert.strictEqual(entries[1].disabled, true);
        assert.strictEqual(entries[1].kind, 'FACTION');
        assert.deepStrictEqual(entries[1].keys, ['Rust Syndicate']);
    });

    it('readStagedCanonFromBook fetches {prefix}_Canon and gracefully returns [] when missing or errored', async () => {
        let requestedName = null;
        const okEntries = await readStagedCanonFromBook('Dust_Tithe', {
            fetchImpl: async (_url, opts) => {
                requestedName = JSON.parse(opts.body).name;
                return {
                    ok: true,
                    json: async () => ({
                        entries: {
                            0: { uid: 0, comment: 'Cinder Flats', content: '[CORE]\nArid basin.\n[/CORE]', key: ['Cinder Flats'] },
                        },
                    }),
                };
            },
        });
        assert.strictEqual(requestedName, 'Dust_Tithe_Canon');
        assert.strictEqual(okEntries.length, 1);
        assert.strictEqual(okEntries[0].content, 'Arid basin.');

        const missing = await readStagedCanonFromBook('Missing', {
            fetchImpl: async () => ({ ok: false }),
        });
        assert.deepStrictEqual(missing, []);

        const errored = await readStagedCanonFromBook('Broken', {
            fetchImpl: async () => { throw new Error('network down'); },
        });
        assert.deepStrictEqual(errored, []);
    });

    it('reopenInSessionZero preserves exact title, sets rulesetConfirmed=true, unlocks all 4 tabs, restores canon, and seeds snapshots', () => {
        const store = new ConciergeStateStore();
        const dossier = createEmptyDossier('pbta', 'fantasy');
        dossier.meta.title = 'Dust Tithe';
        dossier.meta.premise = 'Water-rights showdown in a red sandstorm.';
        dossier.meta.rulesetConfirmed = true;
        dossier._originChatId = 'Dust_Tithe';
        dossier._originCampaignTitle = 'Dust Tithe';
        dossier.protagonist.name = 'Jon';

        const canon = [{ id: 'c1', comment: 'Water Charter', content: 'Rationed water.', keys: ['water'], kind: 'RULE', importance: 'high', disabled: false }];
        const track = store.reopenInSessionZero(dossier, {
            stagedCanonEntries: canon,
            attachedSources: [{ name: 'lore.txt', chars: 500 }],
        });

        assert.strictEqual(track.dossier.meta.title, 'Dust Tithe', 'Must preserve exact title (no Fork suffix)');
        assert.strictEqual(track.dossier._originChatId, undefined);
        assert.strictEqual(track.dossier._originCampaignTitle, undefined);
        assert.strictEqual(track.rulesetConfirmed, true);
        assert.strictEqual(track.dossier.meta.rulesetConfirmed, true);
        assert.deepStrictEqual(track.unlockedSteps, { initial: true, canon: true, adventure: true, character: true });
        assert.strictEqual(track.stagedCanonEntries.length, 1);
        assert.strictEqual(track.attachedSources.length, 1);
        assert.ok(track.lastSyncedSnapshots.framing);
        assert.ok(track.lastSyncedSnapshots.canon);
        assert.ok(track.lastSyncedSnapshots.adventure);
    });

    it('saveLastFinalizedSnapshot & loadLastFinalizedSnapshot round-trip cleanly via localStorage', () => {
        const memStorage = new Map();
        const prevLocalStorage = globalThis.localStorage;
        globalThis.localStorage = {
            getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
            setItem: (k, v) => memStorage.set(k, String(v)),
            removeItem: (k) => memStorage.delete(k),
        };

        try {
            const store1 = new ConciergeStateStore();
            const dossier = createEmptyDossier('dnd5e', 'fantasy');
            dossier.meta.title = 'Sunken Spire';
            const canon = [{ id: 'c1', comment: 'Tide Gate', content: 'Floods at dusk.', keys: ['gate'], kind: 'LOCATION', importance: 'normal', disabled: false }];

            store1.saveLastFinalizedSnapshot({
                dossier,
                stagedCanonEntries: canon,
                attachedSources: [{ name: 'spire.md', chars: 1200 }],
            });
            assert.ok(memStorage.has(LAST_FINALIZED_SNAPSHOT_KEY));

            const store2 = new ConciergeStateStore();
            const loaded = store2.loadLastFinalizedSnapshot();
            assert.ok(loaded);
            assert.strictEqual(loaded.title, 'Sunken Spire');
            assert.strictEqual(loaded.stagedCanonEntries.length, 1);
            assert.strictEqual(loaded.attachedSources.length, 1);

            store2.clearLastFinalizedSnapshot();
            assert.strictEqual(store2.loadLastFinalizedSnapshot(), null);
        } finally {
            globalThis.localStorage = prevLocalStorage;
        }
    });

    it('wires Reopen buttons, Finalize snapshot capture, and Living World Canon sync across modal, UI, and runner', () => {
        const modalHtml = fs.readFileSync(path.join(rootDir, 'concierge-modal.html'), 'utf8');
        const uiSrc = fs.readFileSync(path.join(rootDir, 'concierge-ui.js'), 'utf8');
        const runnerSrc = fs.readFileSync(path.join(rootDir, 'concierge-runner.js'), 'utf8');

        assert.ok(modalHtml.includes('id="mhc_reopen_in_concierge_btn"'));
        assert.ok(modalHtml.includes('id="mhc_reopen_last_finalized_btn"'));
        assert.ok(uiSrc.includes('export async function reopenActiveCampaignInConcierge()'));
        assert.ok(uiSrc.includes('export async function reopenLastFinalizedCampaign()'));
        assert.ok(uiSrc.includes('conciergeStore.saveLastFinalizedSnapshot('));
        assert.match(runnerSrc, /syncPbtaCampaignUpdates[\s\S]*?injectCanonBook\(chatId,\s*syncCampaignPrefix\)/);
    });
});
