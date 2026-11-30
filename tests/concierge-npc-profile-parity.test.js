import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createEmptyDossier,
    applyDossierUpdates,
    formatDossierForContext,
} from '../concierge-parser.js';
import {
    serializeDossierToMarkdown,
    parseMarkdownToDossier,
} from '../concierge-markdown-codec.js';
import {
    buildNpcEntryContent,
    sanitizeNpcTraitValue,
} from '../concierge-npc-format.js';
import { extractAgnosticAdventureBones } from '../concierge-canon.js';
import { patchNpcLorebookEntry } from '../relationship-narrative-sync.js';

test('applyDossierUpdates parses habits, strengths, flaws, aliases, and partial patches', () => {
    const base = createEmptyDossier();
    const initialOutput = `[UPDATE_DOSSIER]
summary: Added Marta Okonkwo
[NPC]
name: Marta Okonkwo
role: Lighthouse Keeper
gender: female
species: Human
appearance: Weathered face, cropped silver hair, rope-scarred hands
equipment: Oilskin coat, brass storm lantern
personality: Gruff, watchful, quietly generous
background: Keeps the Greywater light for the smugglers' guild.
habits_behaviors: Logs every lantern oil drop in a salt-warped ledger; taps her pipe twice before speaking.
strengths:
- Deadeye harpoon shot
- Encyclopedic knowledge of coastal tides
weaknesses: Deeply distrusts mainland officials, Stubbornly refuses to abandon her post
relationship: Owes the protagonist's mentor an old debt
moves_or_boons: Safe Harbor (Hides allies in the light's cellar)
notes: Wants the guild's missing ledger found.
[/NPC]
[/UPDATE_DOSSIER]`;

    const { updatedDossier: d1 } = applyDossierUpdates(initialOutput, base);
    assert.equal(d1.npcs.length, 1);
    const marta = d1.npcs[0];
    assert.equal(marta.demeanor, 'Gruff, watchful, quietly generous');
    assert.equal(marta.habits, 'Logs every lantern oil drop in a salt-warped ledger; taps her pipe twice before speaking.');
    assert.equal(marta.strengths, 'Deadeye harpoon shot; Encyclopedic knowledge of coastal tides');
    assert.equal(marta.flaws, 'Deeply distrusts mainland officials, Stubbornly refuses to abandon her post');

    // Partial follow-up update touching only relationship must not clobber habits/strengths/flaws
    const followUp = `[UPDATE_DOSSIER]
summary: Updated Marta's bond
[NPC]
name: Marta Okonkwo
relationship: Sworn ally after the storm
[/NPC]
[/UPDATE_DOSSIER]`;
    const { updatedDossier: d2 } = applyDossierUpdates(followUp, d1);
    assert.equal(d2.npcs[0].relationship, 'Sworn ally after the storm');
    assert.equal(d2.npcs[0].habits, marta.habits);
    assert.equal(d2.npcs[0].strengths, marta.strengths);
    assert.equal(d2.npcs[0].flaws, marta.flaws);

    // Context serialization preserves the new fields
    const ctxText = formatDossierForContext(d2);
    assert.ok(ctxText.includes('habits: Logs every lantern oil drop'));
    assert.ok(ctxText.includes('strengths: Deadeye harpoon shot'));
    assert.ok(ctxText.includes('flaws: Deeply distrusts mainland officials'));
});

test('serializeDossierToMarkdown and parseMarkdownToDossier round-trip habits, strengths, and flaws', () => {
    const dossier = createEmptyDossier();
    dossier.meta.title = 'Greywater Watch';
    dossier.npcs.push({
        name: 'Marta Okonkwo',
        role: 'Lighthouse Keeper',
        gender: 'female',
        species: 'Human',
        appearance: 'Weathered face and cropped silver hair',
        equipment: 'Oilskin coat, brass storm lantern',
        demeanor: 'Gruff, watchful, quietly generous',
        background: 'Keeps the Greywater light.',
        habits: 'Taps her pipe twice before speaking.',
        strengths: 'Deadeye harpoon shot, Coastal navigation',
        flaws: 'Distrusts mainland officials',
        relationship: 'Old debt to mentor',
        friendship: 35,
        affection: 0,
        movesOrBoons: 'Safe Harbor',
        notes: 'Missing ledger hook',
    });

    const md = serializeDossierToMarkdown(dossier);
    assert.ok(md.includes('* **Habits/Behaviors:** Taps her pipe twice before speaking.'));
    assert.ok(md.includes('* **Strengths:** Deadeye harpoon shot, Coastal navigation'));
    assert.ok(md.includes('* **Flaws:** Distrusts mainland officials'));

    const parsed = parseMarkdownToDossier(md);
    assert.equal(parsed.npcs.length, 1);
    assert.equal(parsed.npcs[0].habits, 'Taps her pipe twice before speaking.');
    assert.equal(parsed.npcs[0].strengths, 'Deadeye harpoon shot, Coastal navigation');
    assert.equal(parsed.npcs[0].flaws, 'Distrusts mainland officials');

    // Backwards compatibility: legacy markdown without Habits/Strengths/Flaws
    const legacyMd = md
        .replace(/\n\* \*\*Habits\/Behaviors:\*\*[^\n]*/g, '')
        .replace(/\n\* \*\*Strengths:\*\*[^\n]*/g, '')
        .replace(/\n\* \*\*Flaws:\*\*[^\n]*/g, '');
    const legacyParsed = parseMarkdownToDossier(legacyMd);
    assert.equal(legacyParsed.npcs[0].habits, '');
    assert.equal(legacyParsed.npcs[0].strengths, '');
    assert.equal(legacyParsed.npcs[0].flaws, '');
});

test('buildNpcEntryContent emits full 8-section [CORE], strips placeholders, and works for FAE companions', () => {
    assert.equal(sanitizeNpcTraitValue('Unknown'), '');
    assert.equal(sanitizeNpcTraitValue('not established'), '');
    assert.equal(sanitizeNpcTraitValue('Unspecified'), '');
    assert.equal(sanitizeNpcTraitValue('None specified'), '');
    assert.equal(sanitizeNpcTraitValue('Steady hands'), 'Steady hands');

    const faeCompanion = {
        name: 'Tamsin Vale',
        role: 'Companion',
        gender: 'female',
        species: 'Human',
        appearance: 'Rolled-up sleeves, ink-stained knuckles',
        equipment: 'Field satchel, brass compass',
        demeanor: 'Resilient, dry-witted, and loyal',
        background: 'Escaped through imperial cordons.',
        habits: 'Organizes bandages by color even under fire',
        strengths: 'Steady hands under pressure, Field triage (splints, sutures)',
        flaws: 'Refuses to leave wounded behind, Distrusts imperial officers',
        movesOrBoons: '',
        relationship: 'Sworn partner in crime',
        notes: 'Carrying a bloodied map',
    };

    const out = buildNpcEntryContent(faeCompanion);
    assert.ok(out.core.includes('[CORE]'));
    assert.ok(out.core.includes('Species: Human (Female)'));
    assert.ok(out.core.includes('Body: Rolled-up sleeves, ink-stained knuckles'));
    assert.ok(out.core.includes('Worn Equipment: Field satchel, brass compass'));
    assert.ok(out.core.includes('Personality: Resilient, dry-witted, and loyal'));
    assert.ok(out.core.includes('Brief Background: Companion. Escaped through imperial cordons.'));
    assert.ok(out.core.includes('Habits/Behaviors: Organizes bandages by color even under fire'));
    assert.ok(out.core.includes('Strengths:\n- Steady hands under pressure\n- Field triage (splints, sutures)'));
    assert.ok(out.core.includes('Flaws:\n- Refuses to leave wounded behind\n- Distrusts imperial officers'));
    assert.ok(!out.core.includes('Relationship:'));
    assert.ok(out.full.includes('[/CORE]\nRelationship: Sworn partner in crime\nNotes: Carrying a bloodied map'));

    // Placeholders are stripped while strengths + movesOrBoons combine cleanly
    const withPlaceholders = {
        name: 'Bram',
        role: 'Contact',
        appearance: 'Unknown',
        demeanor: 'not established',
        background: 'Unspecified',
        habits: 'None',
        strengths: 'Streetwise',
        flaws: 'N/A',
        movesOrBoons: 'Back-Alley Broker (Finds black-market goods)',
    };
    const out2 = buildNpcEntryContent(withPlaceholders);
    assert.ok(!out2.core.includes('Body:'));
    assert.ok(!out2.core.includes('Personality:'));
    assert.ok(!out2.core.includes('Habits/Behaviors:'));
    assert.ok(!out2.core.includes('Flaws:'));
    assert.ok(out2.core.includes('- Streetwise\n- Move/Boon — Back-Alley Broker (Finds black-market goods)'));
});

test('Relationship Narrative Sync patches both Personality and Habits/Behaviors on Concierge-seeded [CORE]', () => {
    const npc = {
        name: 'Marta Okonkwo',
        role: 'Lighthouse Keeper',
        gender: 'female',
        species: 'Human',
        appearance: 'Weathered face, cropped silver hair',
        demeanor: 'Gruff, watchful, quietly generous',
        background: 'Keeps the Greywater light.',
        habits: 'Taps her pipe twice before speaking.',
        strengths: 'Deadeye harpoon shot',
        flaws: 'Distrusts mainland officials',
    };

    const { full } = buildNpcEntryContent(npc);
    const updated = patchNpcLorebookEntry(full, {
        personality: 'Gruff and watchful with strangers, though openly protective toward Silas',
        habits: 'Taps her pipe twice before speaking, and now keeps a spare mug warm for Silas.',
        milestone: 'Trusted Ally: Saved the Greywater light together.',
    }, 'Day 4');

    assert.ok(updated.includes('Personality: Gruff and watchful with strangers, though openly protective toward Silas'));
    assert.ok(updated.includes('Habits/Behaviors: Taps her pipe twice before speaking, and now keeps a spare mug warm for Silas.'));
    assert.ok(updated.includes('[Day 4] Relationship Milestone: Trusted Ally: Saved the Greywater light together.'));
});

test('extractAgnosticAdventureBones preserves full NPC profile traits across ruleset switches', () => {
    const dossier = createEmptyDossier();
    dossier.npcs.push({
        name: 'Marta Okonkwo',
        role: 'Lighthouse Keeper',
        gender: 'female',
        species: 'Human',
        appearance: 'Weathered face',
        equipment: 'Oilskin coat',
        demeanor: 'Gruff and watchful',
        background: 'Keeps the Greywater light.',
        habits: 'Taps her pipe twice before speaking.',
        strengths: 'Deadeye harpoon shot',
        flaws: 'Distrusts mainland officials',
        relationship: 'Old debt',
    });

    const bones = extractAgnosticAdventureBones(dossier);
    assert.equal(bones.npcs.length, 1);
    assert.equal(bones.npcs[0].habits, 'Taps her pipe twice before speaking.');
    assert.equal(bones.npcs[0].strengths, 'Deadeye harpoon shot');
    assert.equal(bones.npcs[0].flaws, 'Distrusts mainland officials');
    assert.equal(bones.npcs[0].appearance, 'Weathered face');
    assert.equal(bones.npcs[0].demeanor, 'Gruff and watchful');
});
