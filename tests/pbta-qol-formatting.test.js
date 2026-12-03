import assert from 'node:assert';
import {
    PBTA_GENRES,
    buildPbtACartridge,
    buildPbtAStockPrompts,
    buildPbtAQuickStartInstructions,
    formatInitialPbtaMemo,
} from '../pbta-ruleset.js';
import { buildMonsterEntryContent } from '../concierge-npc-format.js';

console.log('--- Running PbtA QoL Formatting Test Suite ---');

// 1. Verify all 12 genre presets generate valid cartridges with ((PILLS)) prompts
const genres = Object.keys(PBTA_GENRES);
assert.strictEqual(genres.length, 12, `Expected 12 genres, found ${genres.length}`);

for (const genreKey of genres) {
    const cartridge = buildPbtACartridge(genreKey);
    assert.ok(cartridge, `Cartridge should build for genre: ${genreKey}`);
    const prompts = cartridge.payload.stockPrompts;

    // Character prompt
    assert.ok(prompts.character.includes('5/5 HP | Harm: 0/5'), `Character missing 5/5 HP in ${genreKey}`);
    assert.ok(prompts.character.includes('((PILLS)) Moves:'), `Character missing ((PILLS)) Moves in ${genreKey}`);
    assert.ok(prompts.character.includes('((PILLS)) Gear:'), `Character missing ((PILLS)) Gear in ${genreKey}`);
    assert.ok(prompts.character.includes('((PILLS)) Conditions:'), `Character missing ((PILLS)) Conditions in ${genreKey}`);

    // Party prompt
    assert.ok(prompts.party.includes('5/5 HP | Harm: 0/5'), `Party missing 5/5 HP in ${genreKey}`);
    assert.ok(prompts.party.includes('((PILLS)) Moves:'), `Party missing ((PILLS)) Moves in ${genreKey}`);
    assert.ok(prompts.party.includes('((PILLS)) Gear:'), `Party missing ((PILLS)) Gear in ${genreKey}`);
    assert.ok(prompts.party.includes('((PILLS)) Bonds:'), `Party missing ((PILLS)) Bonds in ${genreKey}`);
    assert.ok(prompts.party.includes('((PILLS)) Conditions:'), `Party missing ((PILLS)) Conditions in ${genreKey}`);

    // Combat prompt
    assert.ok(prompts.combat.includes('((PILLS)) Attacks:'), `Combat missing ((PILLS)) Attacks in ${genreKey}`);
}
console.log('✓ All 11 genre presets generate valid ((PILLS)) and tandem HP prompts');

// 2. Quick Start instructions
const qs = buildPbtAQuickStartInstructions('fantasy', 'Geralt', 'Monster hunt');
assert.ok(qs.includes('5/5 HP | Harm: 0/5'), 'Quick Start mandate missing 5/5 HP');
assert.ok(qs.includes('((PILLS)) Moves:'), 'Quick Start mandate missing ((PILLS)) Moves');
assert.ok(qs.includes('((PILLS)) Gear:'), 'Quick Start mandate missing ((PILLS)) Gear');
assert.ok(qs.includes('((PILLS)) Conditions:'), 'Quick Start mandate missing ((PILLS)) Conditions');
assert.ok(qs.length <= 950, `Quick Start instructions length (${qs.length}) must be <= 950 to fit upstream 1000 char limit`);
console.log('✓ Quick Start instructions mandate tandem HP and ((PILLS)) within safe length budget');

// 3. formatInitialPbtaMemo with solo protagonist
const soloDossier = {
    protagonist: {
        name: 'Deckard',
        playbook: 'Blade Runner',
        harm: { max: 4, armor: 1 },
        stats: { Cool: 2, Edge: 1, Hard: 1, Mind: 0, Synth: -1 },
        startingMoves: [
            'Assess Situation (+Mind): Scan for exits and blind spots',
            'Act Under Pressure (+Cool) (Stay icy under fire)',
        ],
        gear: ['Blaster pistol', 'Longcoat'],
    },
    theKick: { startingLocation: 'Sector 4 Neon Alley' },
    config: { harmMax: 4, pacingXp: 5, partyMode: 'solo' },
};
const soloMemo = formatInitialPbtaMemo(soloDossier);
assert.ok(soloMemo.includes('Deckard (Blade Runner): 4/4 HP | Harm: 0/4 | Armor: 1'), 'Solo memo missing 4/4 HP anchor');
assert.ok(soloMemo.includes('((PILLS)) Moves: Assess Situation [+Mind] (Scan for exits and blind spots), Act Under Pressure [+Cool] (Stay icy under fire)'), 'Solo memo missing normalized ((PILLS)) moves with [+Stat] tags');
assert.ok(soloMemo.includes('((PILLS)) Gear: Blaster pistol, Longcoat'), 'Solo memo missing ((PILLS)) Gear');
assert.ok(soloMemo.includes('((PILLS)) Conditions: None'), 'Solo memo missing ((PILLS)) Conditions');
assert.ok(!soloMemo.includes('[PARTY]'), 'Solo memo should not have [PARTY] block');
console.log('✓ formatInitialPbtaMemo correctly formats solo protagonist with 4/4 HP, normalized pill moves, and pill gear');

// 3b. Regression test: multi-clause moves with internal commas/colons and equipment fallback
const aelionDossier = {
    protagonist: {
        name: 'Aelion',
        playbook: 'The Delver',
        harm: { max: 5, armor: 1 },
        stats: { Might: 1, Agility: 2, Lore: 1, Grit: 0, Presence: -1 },
        startingMoves: [
            'Jury-Rigged Trap (+Lore) When you hastily rig a snare or deadfall using dungeon debris, roll+Lore. On a 10+, it holds fast or deals +1 Harm. On a 7-9, choose one: your trap fails after one trigger, it makes loud noise, or you leave a tool behind.',
            'Volley (+Agility) When you strike from a distance with your bow, roll+Agility. On a 10+, you have a clear shot—deal your damage. On a 7-9, choose one (whichever you choose you still deal damage): you have to move to get the shot placing you in danger, you have to take what you can get (-1d6 damage), or you have to take several shots, reducing your ammo by 1.',
        ],
        gear: ['Essential adventurer kit', 'Signature weapon (close, 2 Harm)'],
        equipment: 'Composite shortbow (near/far, 2 Harm), Quiver of iron-tipped arrows (3 Ammo), Delver\'s grappling hook and 50ft silk rope',
        conditions: ['(-) Starting injury or weakness: Tinnitus from an old blast, disorientation in absolute silence'],
    },
    theKick: { startingLocation: 'The Flooded Cistern' },
    config: { harmMax: 5, pacingXp: 5, partyMode: 'solo' },
};
const aelionMemo = formatInitialPbtaMemo(aelionDossier);
assert.ok(aelionMemo.includes('((PILLS)) Moves: Jury-Rigged Trap [+Lore] (When you hastily rig a snare or deadfall using dungeon debris, roll+Lore.'), 'Multi-clause move should wrap full description inside parens after [+Stat]');
assert.ok(aelionMemo.includes('Volley [+Agility] (When you strike from a distance with your bow, roll+Agility.'), 'Second multi-clause move should wrap cleanly without nested parens');
assert.ok(!aelionMemo.includes('Essential adventurer kit'), 'Should prefer specific equipment over generic placeholder gear');
assert.ok(aelionMemo.includes('((PILLS)) Gear: Composite shortbow (near/far, 2 Harm), Quiver of iron-tipped arrows (3 Ammo)'), 'Equipment string should split only at top-level commas');
assert.ok(!aelionMemo.includes('Starting injury or weakness'), 'Echoed condition prompt placeholder should be stripped');
assert.ok(aelionMemo.includes('((PILLS)) Conditions: (-) Tinnitus from an old blast, (-) Disorientation in absolute silence'), 'Conditions should normalize cleanly with (-) prefix');
console.log('✓ Multi-clause moves, equipment fallback, and condition sanitization verified');

// 4. formatInitialPbtaMemo with party companions
const squadDossier = {
    ...soloDossier,
    config: { harmMax: 5, pacingXp: 5, partyMode: 'squad' },
    party: [
        {
            name: 'Rachael',
            role: 'Companion',
            movesOrBoons: 'Nexus Empathy: Read synth emotional resonance',
            appearance: 'Dark tailored suit, obsidian eyes',
            relationship: 'Bound by secret origin',
            equipment: 'Derringer pistol (2 Harm)',
        },
    ],
};
const squadMemo = formatInitialPbtaMemo(squadDossier);
assert.ok(squadMemo.includes('[PARTY]'), 'Squad memo must include [PARTY]');
assert.ok(squadMemo.includes('Rachael (Companion): 5/5 HP | Harm: 0/5 | Armor: 0'), 'Companion missing 5/5 HP');
assert.ok(squadMemo.includes('((PILLS)) Moves: Nexus Empathy (Read synth emotional resonance)'), 'Companion boon missing normalized ((PILLS))');
assert.ok(squadMemo.includes('((PILLS)) Gear: Derringer pistol (2 Harm)'), 'Companion gear missing ((PILLS))');
assert.ok(squadMemo.includes('((PILLS)) Bonds: Bound by secret origin'), 'Companion bond missing ((PILLS))');
assert.ok(squadMemo.includes('((PILLS)) Conditions: None'), 'Companion missing ((PILLS)) Conditions');
console.log('✓ formatInitialPbtaMemo correctly formats squad companions with 5/5 HP, ((PILLS)) moves, gear, and bonds');

// 4b. Verify archetype preference and prevention of nested parentheses like (Companion (Party))
const charlenDossier = {
    ...soloDossier,
    config: { harmMax: 5, pacingXp: 5, partyMode: 'squad' },
    party: [
        {
            name: 'Charlen',
            role: 'Companion (Party)',
            archetype: 'Veteran Scout',
            movesOrBoons: 'Tactical Support (+1 forward on defense or positioning when standing near companion)',
            appearance: 'Lean build, practical leather armor, messy chestnut hair',
            relationship: 'Bond with protagonist (Veteran Scout mentoring new recruit)',
            equipment: 'Shortsword, Shield, Satchel of Bandages & Salves',
        },
        {
            name: 'Brant',
            role: 'Companion (Party)', // No archetype provided, tests (Party) stripping
            movesOrBoons: 'Field First Aid',
        },
    ],
};
const charlenMemo = formatInitialPbtaMemo(charlenDossier);
assert.ok(charlenMemo.includes('- Charlen (Veteran Scout): 5/5 HP | Harm: 0/5 | Armor: 0'), 'Charlen should render with archetype Veteran Scout');
assert.ok(charlenMemo.includes('- Brant (Companion): 5/5 HP | Harm: 0/5 | Armor: 0'), 'Brant should strip (Party) and avoid nested parens');

// Verify upstream normalizeEntityName simulation extracts clean name without dangling parenthesis
const simulateNormalizeEntityName = (name) => name.replace(/\s*\(.*?\)/g, '').trim();
assert.strictEqual(simulateNormalizeEntityName('Charlen (Veteran Scout)'), 'Charlen', 'Charlen entity name cleans without dangling parens');
assert.strictEqual(simulateNormalizeEntityName('Brant (Companion)'), 'Brant', 'Brant entity name cleans without dangling parens');
console.log('✓ Companion archetype title resolution & nested paren prevention verified');

// 5. buildMonsterEntryContent
const mockMonster = {
    name: 'Gargoyle Stalker',
    harm: 3,
    armor: 2,
    attacks: ['Stone Claws (2 Harm, hand)', 'Dive Bomb (3 Harm, far, clumsy)'],
    weakness: 'Blunt sonic impact',
    impendingDoom: ['Roosting', 'Cathedral strike'],
};
const fieldNames = {
    sec_background: 'Background',
    sec_strengths: 'Attacks / Strengths',
    sec_flaws: 'Weaknesses',
    sec_combat_profile: 'Combat Profile',
};
const monsterEntry = buildMonsterEntryContent(mockMonster, fieldNames);
assert.ok(monsterEntry.core.includes('Gargoyle Stalker: 3/3 HP | Harm: 0/3 | Armor: 2'), 'Monster missing 3/3 HP');
assert.ok(monsterEntry.core.includes('((PILLS)) Attacks: Stone Claws (2 Harm, hand), Dive Bomb (3 Harm, far, clumsy)'), 'Monster missing ((PILLS)) Attacks');
assert.ok(monsterEntry.core.includes('((PILLS)) Weakness: Blunt sonic impact'), 'Monster missing ((PILLS)) Weakness');
console.log('✓ buildMonsterEntryContent generates ((PILLS)) attacks and weaknesses');

console.log('--- ALL STAGE 3 TESTS PASSED CLEANLY! ---');
