import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { stripConciergeStateBlocks } from '../concierge-block-lexer.js';
import { applyDossierUpdates, createEmptyDossier, formatDossierForContext } from '../concierge-parser.js';
import { serializeDossierToMarkdown, parseMarkdownToDossier } from '../concierge-markdown-codec.js';
import { extractAgnosticAdventureBones } from '../concierge-canon.js';
import { buildStage3AdventureBuilderPrompt } from '../concierge-prompt.js';
import { getMergedDossierNpcList, prepareCampaignLorebookDistributions } from '../concierge-lore-distributor.js';
import { formatInitialPbtaMemo, resolveStartingPartyMembers, buildCampaignContextSnippets } from '../pbta-ruleset.js';
import { systemRegistry } from '../concierge-system-registry.js';
import '../concierge-system-dnd5e.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

describe('Concierge Starting Party Separation & 3-Scenario Handoff', () => {
    it('strips [PARTY_MEMBER], [REMOVE_PARTY_MEMBER], and [CLEAR_PARTY] cleanly in lexer', () => {
        const raw = `Here is the party!\n[UPDATE_DOSSIER]\n[PARTY_MEMBER: Lyra]\nname: Lyra\nrole: Companion\n[/PARTY_MEMBER]\n[REMOVE_PARTY_MEMBER: Old Guard]\n[CLEAR_PARTY]\n[/UPDATE_DOSSIER]`;
        const stripped = stripConciergeStateBlocks(raw);
        assert.strictEqual(stripped, 'Here is the party!');
    });

    it('parses [PARTY_MEMBER], deduplicates against dossier.npcs, and round-trips through markdown codec & agnostic bones', () => {
        const dossier = createEmptyDossier('pbta', 'fantasy');
        assert.deepStrictEqual(dossier.party, []);

        // First add Lyra as an NPC, then promote via [PARTY_MEMBER] -> should deduplicate out of npcs
        const step1 = applyDossierUpdates(
            `[UPDATE_DOSSIER]\n[NPC: Lyra]\nname: Lyra\nrole: Mentor\n[/NPC]\n[NPC: Guildmaster Bram]\nname: Guildmaster Bram\nrole: Patron\n[/NPC]\n[/UPDATE_DOSSIER]`,
            dossier,
        );
        assert.strictEqual(step1.updatedDossier.npcs.length, 2);

        const step2 = applyDossierUpdates(
            `[UPDATE_DOSSIER]\n[PARTY_MEMBER: Lyra]\nname: Lyra\nrole: Companion\narchetype: Ranger\nhp: 14/14\nac: 14\n[/PARTY_MEMBER]\n[/UPDATE_DOSSIER]`,
            step1.updatedDossier,
        );
        assert.strictEqual(step2.updatedDossier.party.length, 1);
        assert.strictEqual(step2.updatedDossier.party[0].name, 'Lyra');
        assert.strictEqual(step2.updatedDossier.npcs.length, 1);
        assert.strictEqual(step2.updatedDossier.npcs[0].name, 'Guildmaster Bram');

        const ctxText = formatDossierForContext(step2.updatedDossier);
        assert.match(ctxText, /Starting Party \(1\):/);
        assert.match(ctxText, /\[PARTY_MEMBER\]/);

        const md = serializeDossierToMarkdown(step2.updatedDossier);
        assert.match(md, /## 🛡️ Starting Party:/);
        const parsedMd = parseMarkdownToDossier(md);
        assert.strictEqual(parsedMd.party.length, 1);
        assert.strictEqual(parsedMd.party[0].name, 'Lyra');
        assert.strictEqual(parsedMd.npcs.length, 1);
        assert.strictEqual(parsedMd.npcs[0].name, 'Guildmaster Bram');

        const bones = extractAgnosticAdventureBones(step2.updatedDossier);
        assert.strictEqual(bones.party.length, 1);
        assert.strictEqual(bones.party[0].name, 'Lyra');

        // Removal & clear
        const step3 = applyDossierUpdates(`[UPDATE_DOSSIER]\n[REMOVE_PARTY_MEMBER: Lyra]\n[/UPDATE_DOSSIER]`, step2.updatedDossier);
        assert.strictEqual(step3.updatedDossier.party.length, 0);
    });

    it('Scenario 1: Party ON with empty Starting Party keeps Mentor/Patron in _NPCs only and omits [PARTY] in PbtA & D&D 5e', async () => {
        const dossier = createEmptyDossier('pbta', 'fantasy');
        dossier.config.partyMode = 'squad';
        dossier.protagonist.name = 'Kael';
        dossier.party = [];
        dossier.npcs = [{ name: 'Elder Vance', role: 'Mentor', appearance: 'White-bearded sage' }];

        assert.deepStrictEqual(resolveStartingPartyMembers(dossier), []);

        const pbtaMemo = formatInitialPbtaMemo(dossier);
        assert.ok(!pbtaMemo.includes('[PARTY]'), 'PbtA memo must omit [PARTY] when Starting Party is empty');

        const dndAdapter = systemRegistry.get('dnd5e');
        const dndMemo = dndAdapter.formatInitialMemo(dossier);
        assert.ok(!dndMemo.includes('[PARTY]'), 'D&D 5e memo must omit [PARTY] when Starting Party is empty');

        const dist = prepareCampaignLorebookDistributions(dossier);
        assert.strictEqual(dist.npcs.length, 1);
        assert.strictEqual(dist.npcs[0].name, 'Elder Vance');

        const settings = { modules: { party: false, 'benched party': false }, syspromptModules: {}, blockOrder: ['COMBAT', 'CHARACTER'] };
        await dndAdapter.installCartridge('fantasy', { partyMode: 'squad', dossier }, { rpgSettings: settings });
        assert.strictEqual(settings.modules.party, true);
        assert.strictEqual(settings.modules['benched party'], true);
        assert.ok(settings.blockOrder.includes('PARTY'));
    });

    it('Scenario 2: Party ON with Starting Party merges members into both _NPCs lorebook and Turn 1 [PARTY] in PbtA & D&D 5e', () => {
        const dossier = createEmptyDossier('dnd5e', 'fantasy');
        dossier.config.partyMode = 'duo';
        dossier.protagonist.name = 'Jon';
        dossier.party = [{ name: 'Lyra', role: 'Companion', archetype: 'Ranger', hp: '14/14', ac: '14', attacks: 'Longbow +5 (1d8+3)' }];
        dossier.npcs = [{ name: 'Mayor Holt', role: 'Patron', appearance: 'Stern official' }];

        const merged = getMergedDossierNpcList(dossier);
        assert.deepStrictEqual(merged.map(m => m.name), ['Lyra', 'Mayor Holt']);

        const dist = prepareCampaignLorebookDistributions(dossier);
        assert.deepStrictEqual(dist.npcs.map(n => n.name), ['Lyra', 'Mayor Holt']);

        const pbtaMemo = formatInitialPbtaMemo(dossier);
        assert.match(pbtaMemo, /\[PARTY\][\s\S]*Lyra[\s\S]*\[\/PARTY\]/);
        assert.ok(!pbtaMemo.includes('Mayor Holt'), 'World NPC Mayor Holt must not enter [PARTY]');

        const dndAdapter = systemRegistry.get('dnd5e');
        const dndMemo = dndAdapter.formatInitialMemo(dossier);
        assert.match(dndMemo, /\[PARTY\][\s\S]*Lyra \(Ranger, Lv 1\): 14\/14 HP \| AC: 14[\s\S]*\[\/PARTY\]/);
        assert.ok(!dndMemo.includes('Mayor Holt'));
    });

    it('Scenario 3: Party OFF (solo) disables D&D 5e party modules, keeps draft party non-destructive, puts companion in _NPCs, and emits <companion_note>', async () => {
        const dossier = createEmptyDossier('dnd5e', 'fantasy');
        dossier.config.partyMode = 'solo';
        dossier.protagonist.name = 'Jon';
        dossier.party = [{ name: 'Saved Squadmate', role: 'Companion' }];
        dossier.npcs = [{ name: 'Pip', role: 'Traveling Companion', appearance: 'Nimble halfling chronicler' }];

        assert.deepStrictEqual(resolveStartingPartyMembers(dossier), []);
        assert.strictEqual(dossier.party.length, 1, 'Solo mode must preserve dossier.party non-destructively');

        const dndAdapter = systemRegistry.get('dnd5e');
        const dndMemo = dndAdapter.formatInitialMemo(dossier);
        assert.ok(!dndMemo.includes('[PARTY]'));

        const settings = {
            modules: { party: true, 'benched party': true },
            syspromptModules: {},
            blockOrder: ['COMBAT', 'CHARACTER', 'PARTY', 'INVENTORY'],
        };
        await dndAdapter.installCartridge('fantasy', { partyMode: 'solo', dossier }, { rpgSettings: settings });
        assert.strictEqual(settings.modules.party, false);
        assert.strictEqual(settings.modules['benched party'], false);
        assert.strictEqual(settings.syspromptModules['[PARTY]_mechanics'], false);
        assert.ok(!settings.blockOrder.includes('PARTY'));

        const { snippets } = buildCampaignContextSnippets('dnd5e', { partyMode: 'solo', dossier }, dossier.config);
        const note = snippets.find(s => s.tag === 'companion_note');
        assert.ok(note, 'Solo mode with traveling companion must emit <companion_note>');
        assert.match(note.content, /Pip/);
        assert.match(note.content, /do NOT create a \[PARTY\] block/i);
    });

    it('adapts Stage 3 prompt directives for solo vs squad and wires Starting Party UI controls', () => {
        const soloPrompt = buildStage3AdventureBuilderPrompt({
            meta: { ruleset: 'dnd5e' },
            config: { partyMode: 'solo' },
        });
        assert.match(soloPrompt, /Active Party Mode \(`solo` — Party Mechanics OFF\)/);
        assert.match(soloPrompt, /Do NOT emit `\[PARTY_MEMBER\]`/);

        const squadPrompt = buildStage3AdventureBuilderPrompt({
            meta: { ruleset: 'pbta' },
            config: { partyMode: 'squad' },
        });
        assert.match(squadPrompt, /Active Party Mode \(`squad` — Party Mechanics ON\)/);
        assert.match(squadPrompt, /Keep stay-at-home mentors, patrons, quest-givers, and town contacts in `\[NPC\]`/);

        const modalHtml = fs.readFileSync(path.join(rootDir, 'concierge-modal.html'), 'utf8');
        const deckSrc = fs.readFileSync(path.join(rootDir, 'concierge-deck-renderer.js'), 'utf8');
        const uiSrc = fs.readFileSync(path.join(rootDir, 'concierge-ui.js'), 'utf8');

        assert.ok(modalHtml.includes('id="mhc_deck_party_list"'));
        assert.ok(deckSrc.includes('mhc-deck-move-party-btn'));
        assert.ok(uiSrc.includes("$('#mhc_concierge_modal').on('click', '.mhc-deck-move-party-btn'"));
    });
});
