import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CAMPAIGN_TEMPO_MODES, resolveCampaignTempo, buildCampaignContextSnippets } from '../pbta-ruleset.js';
import { applyCampaignTempoToRpgSettings } from '../concierge-runner.js';
import { systemRegistry } from '../concierge-system-registry.js';
import '../concierge-system-pbta.js';
import '../concierge-system-fae.js';
import '../concierge-system-dnd5e.js';
import { applyDossierUpdates } from '../concierge-parser.js';
import { serializeDossierToMarkdown, parseMarkdownToDossier } from '../concierge-markdown-codec.js';
import { buildStage3AdventureBuilderPrompt } from '../concierge-prompt.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

describe('Universal Campaign Tempo / Pacing & Random Events Dial (Option A)', () => {
    it('defines all 4 canonical tempo modes and resolves defaults cleanly', () => {
        assert.deepStrictEqual(Object.keys(CAMPAIGN_TEMPO_MODES), [
            'action_serial',
            'gritty_default',
            'slow_burn',
            'slice_of_life',
        ]);
        assert.strictEqual(CAMPAIGN_TEMPO_MODES.action_serial.label, 'Instant Action');
        assert.strictEqual(CAMPAIGN_TEMPO_MODES.gritty_default.label, 'Balanced');
        assert.strictEqual(CAMPAIGN_TEMPO_MODES.slow_burn.label, 'Slow Burn');
        assert.strictEqual(CAMPAIGN_TEMPO_MODES.slice_of_life.label, 'Slice of Life');

        assert.strictEqual(resolveCampaignTempo({}), 'gritty_default');
        assert.strictEqual(resolveCampaignTempo({ config: { actionTempo: 'slice_of_life' } }), 'slice_of_life');
        assert.strictEqual(resolveCampaignTempo({ config: { knobs: { action_tempo: 'slow_burn' } } }), 'slow_burn');
        assert.strictEqual(resolveCampaignTempo({ config: { actionTempo: 'invalid_value' } }), 'gritty_default');
    });

    it('applyCampaignTempoToRpgSettings maps slice_of_life to upstream downtime and preserves independent randomEvents toggle', () => {
        const rpgSettings = {
            narrativePacing: 'normal',
            syspromptModules: { random_events: true },
            chatStates: {
                chat_1: { setup: { narrativePacing: 'normal', syspromptModules: { random_events: true } } },
            },
        };

        // Slice of Life with default randomEvents (true)
        const res1 = applyCampaignTempoToRpgSettings(
            rpgSettings,
            { config: { actionTempo: 'slice_of_life' } },
            'chat_1',
        );
        assert.strictEqual(res1.narrativePacing, 'downtime');
        assert.strictEqual(rpgSettings.narrativePacing, 'downtime');
        assert.strictEqual(rpgSettings.syspromptModules.random_events, true);
        assert.strictEqual(rpgSettings.chatStates.chat_1.narrativePacing, 'downtime');
        assert.strictEqual(rpgSettings.chatStates.chat_1.actionTempo, 'slice_of_life');
        assert.strictEqual(rpgSettings.chatStates.chat_1.setup.narrativePacing, 'downtime');

        // Explicit randomEvents: false
        applyCampaignTempoToRpgSettings(
            rpgSettings,
            { config: { actionTempo: 'action_serial', randomEvents: false } },
            'chat_1',
        );
        assert.strictEqual(rpgSettings.narrativePacing, 'normal');
        assert.strictEqual(rpgSettings.syspromptModules.random_events, false);
        assert.strictEqual(rpgSettings.chatStates.chat_1.randomEvents, false);
        assert.strictEqual(rpgSettings.chatStates.chat_1.setup.syspromptModules.random_events, false);
    });

    it('buildCampaignContextSnippets emits <campaign_pacing> for PbtA & D&D 5e on action_serial and slow_burn, and omits on balanced/slice_of_life/fae', () => {
        const pbtaSerial = buildCampaignContextSnippets('pbta', { actionTempo: 'action_serial' });
        assert.ok(pbtaSerial.snippets.some(s => s.tag === 'campaign_pacing' && s.origin === 'custom' && s.content.includes('Instant Action')));

        const dndSlow = buildCampaignContextSnippets('dnd5e', { actionTempo: 'slow_burn' });
        assert.ok(dndSlow.snippets.some(s => s.tag === 'campaign_pacing' && s.origin === 'custom' && s.content.includes('Slow Burn')));

        const pbtaBalanced = buildCampaignContextSnippets('pbta', { actionTempo: 'gritty_default' });
        assert.ok(!pbtaBalanced.snippets.some(s => s.tag === 'campaign_pacing'));

        const pbtaSlice = buildCampaignContextSnippets('pbta', { actionTempo: 'slice_of_life' });
        assert.ok(!pbtaSlice.snippets.some(s => s.tag === 'campaign_pacing'));

        const faeSerial = buildCampaignContextSnippets('fae', { actionTempo: 'action_serial' });
        assert.ok(!faeSerial.snippets.some(s => s.tag === 'campaign_pacing'));
    });

    it('exposes actionTempo and randomEvents dials across all 3 ruleset adapters and removes FAE-only click guard', () => {
        for (const id of ['dnd5e', 'pbta', 'fae']) {
            const adapter = systemRegistry.get(id);
            assert.ok(adapter, `Adapter ${id} must be registered`);
            assert.strictEqual(adapter.hasDial('actionTempo'), true, `${id} must support actionTempo dial`);
            assert.strictEqual(adapter.hasDial('randomEvents'), true, `${id} must support randomEvents dial`);
        }

        const modalHtml = fs.readFileSync(path.join(rootDir, 'concierge-modal.html'), 'utf8');
        assert.ok(modalHtml.includes('id="mhc_dial_random_events_btn"'));
        assert.doesNotMatch(modalHtml, /id="mhc_dial_tempo_btn"[^>]*display:\s*none/);

        const uiSrc = fs.readFileSync(path.join(rootDir, 'concierge-ui.js'), 'utf8');
        const tempoHandlerMatch = uiSrc.match(/\$\('#mhc_dial_tempo_btn'\)\.on\('click',[\s\S]*?\}\);/);
        assert.ok(tempoHandlerMatch, 'Tempo click handler must exist');
        assert.doesNotMatch(tempoHandlerMatch[0], /if\s*\(\s*!isFae\s*\)\s*return;/);
        assert.ok(uiSrc.includes("$('#mhc_dial_random_events_btn').on('click'"));
    });

    it('parses and round-trips action_tempo and random_events across parser and markdown codec', () => {
        const baseDossier = {
            meta: { title: 'Cozy Bakery', premise: 'Running a quiet coastal bakery.', ruleset: 'dnd5e' },
            config: { playstyle: 'cyoa_5', harmMax: 5, partyMode: 'solo', actionTempo: 'gritty_default', randomEvents: true },
        };

        const { updatedDossier } = applyDossierUpdates(
            `[UPDATE_DOSSIER]\n[CONFIG]\naction_tempo: slice_of_life\nrandom_events: false\n[/CONFIG]\n[/UPDATE_DOSSIER]`,
            baseDossier,
        );

        assert.strictEqual(updatedDossier.config.actionTempo, 'slice_of_life');
        assert.strictEqual(updatedDossier.config.randomEvents, false);

        const md = serializeDossierToMarkdown(updatedDossier);
        assert.match(md, /\*\*Action Tempo:\*\*\s*slice_of_life/i);
        assert.match(md, /\*\*Random Events:\*\*\s*Disabled/i);

        const reconstituted = parseMarkdownToDossier(md);
        assert.strictEqual(reconstituted.config.actionTempo, 'slice_of_life');
        assert.strictEqual(reconstituted.config.randomEvents, false);
    });

    it('adapts Stage 3 Adventure prompt [KICK] guidance to the active tempo mode', () => {
        const slicePrompt = buildStage3AdventureBuilderPrompt({
            meta: { ruleset: 'pbta' },
            config: { actionTempo: 'slice_of_life' },
        });
        assert.match(slicePrompt, /Active Campaign Pacing \(Slice of Life/i);
        assert.match(slicePrompt, /Do NOT invent a lethal ambush/i);

        const serialPrompt = buildStage3AdventureBuilderPrompt({
            meta: { ruleset: 'dnd5e' },
            config: { actionTempo: 'action_serial' },
        });
        assert.match(serialPrompt, /Active Campaign Pacing \(Instant Action/i);
        assert.match(serialPrompt, /IN MEDIA RES/i);
    });
});
