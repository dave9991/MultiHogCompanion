/**
 * tests/fae-concierge-cyoa.test.js — MultiHog Companion
 *
 * Comprehensive test suite verifying Freeform Attrition Engine (FAE)
 * support across the Session Zero Concierge and CYOA Choice Engine:
 * 1. FAE Empty Dossier initialization & untouched detection
 * 2. Parsing FAE [UPDATE_DOSSIER] blocks (pools, knobs, tags, trait qualification, encounter barriers)
 * 3. Dossier formatting and serialization to Markdown roundtrip
 * 4. FAE Concierge system prompts and builder prompts
 * 5. CYOA Choice Engine prompt generation & Downed / Zero-state detection for FAE
 * 6. Concierge Runner launch alias and FAE integration
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import {
    createEmptyDossier,
    isDossierEmptyOrUntouched,
    applyDossierUpdates,
    formatDossierForContext,
    serializeDossierToMarkdown,
    parseMarkdownToDossier,
    healAndNormalizeDossier,
    sanitizeHeroicDomain,
} from '../concierge-parser.js';

import {
    buildConciergeSystemPrompt,
    buildFaeConciergeSystemPrompt,
    buildConciergeBuilderPrompt,
    buildFaeConciergeBuilderPrompt,
    buildConciergeBuilderContext,
    buildFaeConciergeCriticPrompt,
    buildConciergeCriticPrompt,
    buildConciergeCriticContext,
    buildFaeConciergeTalkerPrompt,
    buildConciergeTalkerPrompt,
    buildConciergeTalkerContext,
    buildConciergeRefinerContext,
} from '../concierge-prompt.js';

import {
    getDraftStorageKey,
} from '../concierge-ui.js';

import {
    isProtagonistDowned,
    buildCyoaPrompt,
    extractChoicesMarkup,
} from '../cyoa-generator.js';

import {
    executeConciergeCampaignLaunch,
    launchPbtaCampaign,
} from '../concierge-runner.js';

import {
    FAE_GENRES,
    buildFaeQuickStartInstructions,
    buildFaeFooterContent,
    buildFaeCyoaPrompt,
    buildFaeCartridge,
} from '../fae-ruleset.js';
import { buildPbtAQuickStartInstructions } from '../pbta-ruleset.js';
import { formatInitialFaeMemo } from '../fae-state-sync.js';
import {
    resolveDossierNamePlaceholders,
    extractContextForPlaceholder,
} from '../namerag-hooks.js';

test('FAE Session Zero Concierge: Dossier Initialization & Untouched Detection', () => {
    const dossier = createEmptyDossier('fae', 'osr_dungeon');

    assert.equal(dossier.meta.ruleset, 'fae');
    assert.equal(dossier.meta.systemKey, 'osr_dungeon');
    assert.equal(dossier.meta.systemLabel, FAE_GENRES.osr_dungeon.label);
    assert.equal(dossier.meta.title, 'Untitled FAE Campaign');

    // Pools initialized matching OSR Dungeon genre
    assert.ok(dossier.pools.health, 'Should have health pool');
    assert.ok(dossier.pools.resolve, 'Should have resolve pool');
    assert.ok(dossier.pools.torch_and_supplies, 'Should have torch_and_supplies pool');
    assert.equal(dossier.pools.health.max, 10);
    assert.equal(dossier.pools.torch_and_supplies.current, 6);

    // Knobs initialized matching OSR Dungeon genre
    assert.equal(dossier.knobs.flee_grace_toggle, false);
    assert.equal(dossier.knobs.base_attrition_shift, 0);
    assert.equal(dossier.knobs.overflow_default, 'lethal');

    // Untouched check
    assert.equal(isDossierEmptyOrUntouched(dossier), true);

    // After modifying title, is no longer untouched
    dossier.meta.title = 'The Sunken Vault';
    assert.equal(isDossierEmptyOrUntouched(dossier), false);
});

test('FAE Session Zero Concierge: Parsing [UPDATE_DOSSIER] with FAE fields & Trait Qualification', () => {
    let dossier = createEmptyDossier('fae', 'cosmic_horror');

    const updateText = `
[UPDATE_DOSSIER]
[META]
title: Shadows Over Arkham
ruleset: fae
system: cosmic_horror
premise: A series of unexplainable disappearances near the Miskatonic docks.
tone: Grim, investigative cosmic dread.
[/META]
[PROTAGONIST]
name: Inspector Thomas Malone
archetype: The Relentless Detective
positive_tags: Revolver .38 (Heavy snubnose), Street-Smart (Underworld informants), Strong [for lifting heavy crates], Calm [under gunfire and shock], Occult Library (Tome access)
negative_tags: Trembling Hands (Nerve Scar)
bio: A veteran investigator burdened by forbidden sights.
[/PROTAGONIST]
[CONFIG]
flee_grace_toggle: false
base_attrition_shift: 1
overflow_default: lethal
simulation_depth: living_world
[/CONFIG]
[MONSTER]
name: Deep One Hybrid
threat_level: 3
layers: 2
pools_at_risk: Health, Sanity
pressures: Crushing Claw Sweep (Health), Chilling Guttural Croak (Sanity)
leverage_barriers: [1. Barnacle-Encrusted Hide] [2. Shadow Camouflage]
full_finish_triggers: Submerge electrical line in the harbor basin, OR flare torch in gills
weakness: Bright magnesium fire
[/MONSTER]
[/UPDATE_DOSSIER]
`;

    const res = applyDossierUpdates(updateText, dossier);
    dossier = res.updatedDossier;

    assert.equal(dossier.meta.ruleset, 'fae');
    assert.equal(dossier.meta.title, 'Shadows Over Arkham');
    assert.equal(dossier.meta.systemKey, 'cosmic_horror');

    // Protagonist & Trait preservation
    assert.equal(dossier.protagonist.name, 'Inspector Thomas Malone');
    assert.equal(dossier.protagonist.archetype, 'The Relentless Detective');
    
    // Positive tags should preserve all valid and qualified tags up to 5
    const tags = dossier.protagonist.positiveTags;
    assert.equal(tags.length, 5);
    assert.ok(tags.some(t => t.includes('Revolver .38')));
    assert.ok(tags.some(t => t.includes('Street-Smart')));
    assert.ok(tags.some(t => t.includes('Strong [for lifting heavy crates]')));
    assert.ok(tags.some(t => t.includes('Calm [under gunfire and shock]')));
    assert.ok(tags.some(t => t.includes('Occult Library')));

    // Negative tags
    assert.ok(dossier.protagonist.negativeTags.some(t => t.includes('Trembling Hands')));
    assert.deepStrictEqual(dossier.protagonist.conditions, [], 'FAE protagonist conditions must remain empty');

    // Knobs in config
    assert.equal(dossier.config.knobs.flee_grace_toggle, false);
    assert.equal(dossier.config.knobs.base_attrition_shift, 1);
    assert.equal(dossier.config.knobs.overflow_default, 'lethal');
    assert.equal(dossier.config.simulationDepth, 'living_world');

    // Monster encounter fields
    assert.equal(dossier.monsters.length, 1);
    const m = dossier.monsters[0];
    assert.equal(m.name, 'Deep One Hybrid');
    assert.equal(m.threatLevel, 3);
    assert.equal(m.layers, 2);
    assert.ok(m.poolsAtRisk.includes('Health'));
    assert.ok(m.pressures.some(p => p.includes('Crushing Claw Sweep')));
    assert.equal(m.leverageBarriers.length, 2);
    assert.ok(m.fullFinishTriggers.includes('Submerge electrical line'));
    assert.ok(res.changes.some(c => c.includes('Added FAE Encounter') || c.includes('Updated FAE Encounter')), 'Must log FAE Encounter in changelog');
    assert.ok(!res.changes.some(c => c.includes('Harm: 4, Armor: 0')), 'Must not leak PbtA Harm/Armor label in FAE changelog');
});

test('FAE Session Zero Concierge: Serialization to Markdown and Context Formatting', () => {
    let dossier = createEmptyDossier('fae', 'cyberpunk_noir');
    dossier.meta.title = 'Neon Shadows';
    dossier.meta.premise = 'A missing executive in the rain-slicked mega-spire.';
    dossier.protagonist.name = 'Kage';
    dossier.protagonist.archetype = 'The Netrunner';
    dossier.protagonist.positiveTags = [
        'Custom Cyberdeck (Direct neural tap)',
        'Monofilament Wire (Silent garrote and cutter)',
    ];
    dossier.protagonist.negativeTags = ['Burned Trace (Heat Scar)'];
    dossier.monsters = [{
        name: 'Arasaka Strike Drone',
        threatLevel: 2,
        layers: 1,
        poolsAtRisk: ['Body', 'Heat & Trace'],
        pressures: ['Gatling Sweep (Body)', 'Telemetry Uplink (Heat & Trace)'],
        leverageBarriers: ['Kinetic Shielding'],
        fullFinishTriggers: ['EMP grenade into vent port'],
    }];

    const md = serializeDossierToMarkdown(dossier);
    assert.ok(md.includes('# 📜 CAMPAIGN DOSSIER: Neon Shadows'));
    assert.ok(md.includes('Freeform Attrition Engine'));
    assert.ok(md.includes('## 👤 Protagonist: Kage'));
    assert.ok(md.includes('### 🏷️ Positive Tags (Signature Gear & Traits):'));
    assert.ok(md.includes('Custom Cyberdeck (Direct neural tap)'));
    assert.ok(md.includes('### 🩹 Scars & Debuffs:'));
    assert.ok(md.includes('Burned Trace (Heat Scar)'));
    assert.ok(md.includes('**Threat Level 2** | **Leverage Layers:**'));
    assert.ok(md.includes('**Leverage Barriers:** Kinetic Shielding'));
    assert.ok(md.includes('**Full-Finish Triggers:** EMP grenade into vent port'));

    // Context format
    const ctx = formatDossierForContext(dossier);
    assert.ok(ctx.includes('[CURRENT_CAMPAIGN_DOSSIER]'));
    assert.ok(ctx.includes('[FAE]'));
    assert.ok(!ctx.includes('conditions:'), 'formatDossierForContext for FAE must omit conditions field');
    assert.ok(ctx.includes('name: Arasaka Strike Drone'));
    assert.ok(ctx.includes('threat_level: 2'));
    assert.ok(ctx.includes('layers: 1'));

    // Normalization should preserve FAE ruleset
    const healed = healAndNormalizeDossier(dossier);
    assert.equal(healed.meta.ruleset, 'fae');
    assert.equal(healed.protagonist.name, 'Kage');
    assert.ok(healed.pools.body, 'Body pool preserved');
});

test('FAE Concierge System Prompts & Builder Prompt Routing', () => {
    // 1. buildFaeConciergeSystemPrompt
    const faePrompt = buildFaeConciergeSystemPrompt({ genreKey: 'cosmic_horror' });
    assert.ok(faePrompt.includes('Freeform Attrition Engine (FAE)'));
    assert.ok(faePrompt.includes('Single-Pass 4dF Resolution'));
    assert.ok(faePrompt.includes('Two-Tier Pool Narration'));
    assert.ok(faePrompt.includes('Strict Prohibition of D&D and 2d6 PbtA Mechanics'));
    assert.ok(faePrompt.includes('NEVER output PbtA 2d6 moves'));
    assert.ok(faePrompt.includes('The Trait Qualification Protocol (Cooperative Qualification)'));
    assert.ok(faePrompt.includes('Tier A (Auto-Qualify Broad Traits)'));
    assert.ok(faePrompt.includes('Tier B (Remove True Omnipotence with Clear Reason)'));
    assert.ok(faePrompt.includes('Strong [for lifting, hauling, or breaching doors]'));
    assert.ok(faePrompt.includes('Zero-Bookkeeping Model'));
    assert.ok(faePrompt.includes('Companion: Name (Role)'));
    assert.ok(faePrompt.includes('Companions as Combined Leverage'));
    assert.ok(faePrompt.includes('osr_dungeon'));
    assert.ok(faePrompt.includes('cyberpunk_noir'));

    // 2. buildConciergeSystemPrompt routing
    const routedFae = buildConciergeSystemPrompt({ ruleset: 'fae' });
    assert.ok(routedFae.includes('Freeform Attrition Engine (FAE)'));

    const routedPbta = buildConciergeSystemPrompt({ ruleset: 'pbta' });
    assert.ok(routedPbta.includes('Powered by the Apocalypse'));

    // 3. buildFaeConciergeBuilderPrompt
    const builderPrompt = buildFaeConciergeBuilderPrompt();
    assert.ok(builderPrompt.includes('[UPDATE_DOSSIER]'));
    assert.ok(builderPrompt.includes('ruleset: fae'));
    assert.ok(builderPrompt.includes('positive_tags:'));
    assert.ok(builderPrompt.includes('flee_grace_toggle:'));
    assert.ok(builderPrompt.includes('threat_level:'));
    assert.ok(builderPrompt.includes('leverage_barriers:'));

    // 4. buildConciergeBuilderPrompt routing
    const routedBuilderFae = buildConciergeBuilderPrompt({ ruleset: 'fae' });
    assert.ok(routedBuilderFae.includes('ruleset: fae'));

    // 5. buildConciergeBuilderContext with FAE dossier
    const dossier = createEmptyDossier('fae', 'cosmic_horror');
    const ctx = buildConciergeBuilderContext(dossier, ['Initialized FAE session']);
    assert.ok(ctx.includes('FAE Blueprint Builder'));
    assert.ok(ctx.includes('ruleset: fae'));
    assert.ok(ctx.includes('positive_tags:'));
});

test('CYOA Choice Engine: FAE Downed & Zero-State Detection', () => {
    // Healthy FAE memo
    const healthyMemo = `[TIME]
Day 1, 09:00 AM
[/TIME]

[LOCATION]
The Old Lighthouse
[/LOCATION]

[CHARACTER]
Thomas Malone (Investigator): 8/8 HP | Pool: Health (8/8) | Scenes: 0/4 | XP: 0/4
((BAR:purple)) Sanity: 6/6 (Zero Debuff: Paranoia | Recovery: scene_breather)
FAE Knobs: Flee Grace: ON | Shift: +0 | Overflow: scar_and_ko
[/CHARACTER]`;

    assert.equal(isProtagonistDowned(healthyMemo, false, true), false);

    // Downed / Zero HP memo
    const downedMemoZeroHp = `[CHARACTER]
Thomas Malone (Investigator): 0/8 HP | Pool: Health (0/8) | Scenes: 1/4 | XP: 1/4
((BAR:purple)) Sanity: 4/6 (Zero Debuff: Paranoia | Recovery: scene_breather)
FAE Knobs: Flee Grace: ON | Shift: +0 | Overflow: scar_and_ko
[/CHARACTER]`;

    assert.equal(isProtagonistDowned(downedMemoZeroHp, false, true), true);

    // Breaking Point status
    const breakingPointMemo = `[CHARACTER]
Thomas Malone (Investigator): 3/8 HP | Pool: Health (3/8)
Status: Incapacitated (BREAKING POINT)
FAE Knobs: Flee Grace: ON | Shift: +0 | Overflow: scar_and_ko
[/CHARACTER]`;

    assert.equal(isProtagonistDowned(breakingPointMemo, false, true), true);

    // Overflow marker
    const overflowMemo = `[CHARACTER]
Thomas Malone (Investigator): 0/8 HP | OVERFLOW TO SANITY
FAE Knobs: Flee Grace: ON | Shift: +0 | Overflow: scar_and_ko
[/CHARACTER]`;

    assert.equal(isProtagonistDowned(overflowMemo, false, true), true);
});

test('CYOA Choice Engine: FAE Prompt Construction & Negative Constraints', () => {
    const memo = `[CHARACTER]
Kage (The Netrunner): 6/8 HP | Pool: Body (6/8)
((BAR:blue)) Nerve: 4/6
Positive Tags: [Subdermal Cyberdeck] [Silenced Pistol]
FAE Knobs: Flee Grace: ON | Shift: +0 | Overflow: scar_and_ko
[/CHARACTER]`;

    const narrative = 'The corporate enforcer steps into the elevator shaft, shotgun leveled at your chest.';

    // Normal active FAE choice prompt
    const { systemPrompt, userPrompt } = buildCyoaPrompt({
        narrative,
        memo,
        isPbta: false,
        isFae: true,
        rpgSettings: { faeGenre: 'cyberpunk_noir', cyoaConfig: { playstyle: 'cyoa_5', cyoaEmojis: true } },
    });

    assert.ok(systemPrompt.includes('Freeform Attrition Engine'));
    assert.ok(systemPrompt.includes('Cyberpunk / Syndicate Noir'));
    assert.ok(systemPrompt.includes('STYLE B BRACKET RULES:'));
    assert.ok(systemPrompt.includes('NO MECHANICAL SCOPE JARGON: NEVER output "Stepping-Stone:"'));
    assert.ok(systemPrompt.includes('TAG MATCHING:'));
    assert.ok(systemPrompt.includes('NEVER output D&D target DCs'));
    assert.ok(systemPrompt.includes('NEVER output PbtA 2d6 move names'));
    assert.ok(userPrompt.includes(narrative));

    // Downed / Zero-state FAE choice prompt
    const downedMemo = `[CHARACTER]
Kage (The Netrunner): 0/8 HP | Pool: Body (0/8)
Status: Incapacitated
FAE Knobs: Flee Grace: ON | Shift: +0 | Overflow: scar_and_ko
[/CHARACTER]`;

    const downedPrompt = buildCyoaPrompt({
        narrative: 'You collapse onto the metal grate as the enforcer racks the slide.',
        memo: downedMemo,
        isPbta: false,
        isFae: true,
        rpgSettings: { faeGenre: 'cyberpunk_noir' },
    });

    assert.ok(downedPrompt.systemPrompt.includes('BREAKING POINT / ZERO-STATE'));
    assert.ok(downedPrompt.systemPrompt.includes('Tags are DISABLED at 0 HP'));
    assert.ok(downedPrompt.systemPrompt.includes('FLEE GRACE ESCAPE / DESPERATE RETREAT'));
    assert.ok(downedPrompt.systemPrompt.includes('PIVOT TO SECONDARY POOL'));
});

test('CYOA Choice Engine: Markup Extraction Resilience', () => {
    const rawFaeOutput = `Here are the choices:
<choices>
<button>1. 🔫 Line up the silenced pistol on the enforcer's hydraulic knee — [Body | +Silenced Pistol]</button>
<button>2. 💻 Deploy an optic glitch packet to blind their cyberware — [Nerve | +Subdermal Cyberdeck]</button>
<button>3. 🏃 Dive through the emergency escape chute into the service vents — [Body]</button>
<button>4. 🎙️ "You don't want to do this, chomba. Arasaka already scrubbed your team's pension."</button>
<button>5. 🛡️ Drop prone behind the server rack and cut the power breakers</button>
</choices>`;

    const parsed = extractChoicesMarkup(rawFaeOutput);
    assert.ok(parsed.startsWith('<choices>'));
    assert.ok(parsed.includes('<button>1. 🔫 Line up the silenced pistol'));
    assert.ok(parsed.includes('<button>5. 🛡️ Drop prone behind'));
    assert.ok(parsed.endsWith('</choices>'));
});

test('Concierge Runner: Campaign Launch Alias and Interface', () => {
    assert.equal(typeof executeConciergeCampaignLaunch, 'function');
    assert.equal(executeConciergeCampaignLaunch, launchPbtaCampaign);
});

describe('FAE Custom Genre & Custom Resource Pools', () => {
    test('1. createEmptyDossier("fae") has genreEstablished === false, while createEmptyDossier("fae", "deep_space") has genreEstablished === true and systemKey === "deep_space"', () => {
        const unestablished = createEmptyDossier('fae');
        assert.equal(unestablished.meta.genreEstablished, false);

        const established = createEmptyDossier('fae', 'deep_space');
        assert.equal(established.meta.genreEstablished, true);
        assert.equal(established.meta.systemKey, 'deep_space');

        const unestablishedPbta = createEmptyDossier('pbta');
        assert.equal(unestablishedPbta.meta.genreEstablished, false);

        const establishedPbta = createEmptyDossier('pbta', 'scifi');
        assert.equal(establishedPbta.meta.genreEstablished, true);
        assert.equal(establishedPbta.meta.systemKey, 'scifi');
    });

    test('2. applyDossierUpdates with custom FAE genre and custom pools replaces default pools and survives healAndNormalizeDossier', () => {
        const initial = createEmptyDossier('fae');
        assert.equal(initial.meta.genreEstablished, false);

        const updateText = `
[UPDATE_DOSSIER]
ruleset: fae
system: custom
system_label: Wuxia Jianghu
[PROTAGONIST]
name: Li Wei
pools: Chi: 10/10 (zero_debuff: Qi Deviation, recovery: camp_or_sleep, overflow: scar_and_ko, drain: on_day_pass:1:Inner demon erosion) | Honor: 6/6 (zero_debuff: Disgraced Outcast, recovery: haven_or_specialist, overflow: scene_fail)
[/PROTAGONIST]
[/UPDATE_DOSSIER]`;

        const res = applyDossierUpdates(updateText, initial);
        assert.equal(res.success, true);
        assert.equal(res.updatedDossier.meta.systemKey, 'custom');
        assert.equal(res.updatedDossier.meta.systemLabel, 'Wuxia Jianghu');
        assert.equal(res.updatedDossier.meta.genreEstablished, true);

        // Replaces the default health/sanity pools so Object.keys is ['chi', 'honor']
        assert.deepEqual(Object.keys(res.updatedDossier.protagonist.pools), ['chi', 'honor']);
        assert.equal(res.updatedDossier.protagonist.pools.chi.current, 10);
        assert.equal(res.updatedDossier.protagonist.pools.chi.max, 10);
        assert.equal(res.updatedDossier.protagonist.pools.chi.zero_debuff, 'Qi Deviation');
        assert.equal(res.updatedDossier.protagonist.pools.chi.passive_drain?.trigger, 'on_day_pass');
        assert.equal(res.updatedDossier.protagonist.pools.chi.passive_drain?.amount, 1);
        assert.equal(res.updatedDossier.protagonist.pools.chi.passive_drain?.flavor, 'Inner demon erosion');
        assert.equal(res.updatedDossier.protagonist.pools.honor.zero_debuff, 'Disgraced Outcast');
        assert.equal(res.updatedDossier.protagonist.pools.honor.on_overflow, 'scene_fail');

        // Preserves custom pools through healAndNormalizeDossier without re-adding health or sanity
        const healed = healAndNormalizeDossier(res.updatedDossier);
        assert.deepEqual(Object.keys(healed.protagonist.pools), ['chi', 'honor']);
        assert.equal(healed.meta.systemKey, 'custom');
        assert.equal(healed.meta.systemLabel, 'Wuxia Jianghu');
        assert.equal(healed.meta.genreEstablished, true);
    });

    test('3. applyDossierUpdates switching from untouched cosmic_horror to built-in system: osr_dungeon updates protagonist.pools', () => {
        const initial = createEmptyDossier('fae');
        assert.deepEqual(Object.keys(initial.protagonist.pools), ['health', 'sanity']);

        const updateText = `
[UPDATE_DOSSIER]
system: osr_dungeon
[/UPDATE_DOSSIER]`;

        const res = applyDossierUpdates(updateText, initial);
        assert.equal(res.success, true);
        assert.equal(res.updatedDossier.meta.systemKey, 'osr_dungeon');
        assert.deepEqual(Object.keys(res.updatedDossier.protagonist.pools), Object.keys(FAE_GENRES.osr_dungeon.pools));
        assert.ok(res.updatedDossier.protagonist.pools.torch_and_supplies);
        assert.ok(res.updatedDossier.protagonist.pools.resolve);
        assert.ok(res.updatedDossier.protagonist.pools.health);
        assert.equal(res.updatedDossier.protagonist.pools.sanity, undefined);
    });
});

test('FAE Session Zero Concierge: Modal HTML header switcher & dynamic elements', () => {
    const modalHtmlPath = path.resolve(__dirname, '../concierge-modal.html');
    const modalHtml = fs.readFileSync(modalHtmlPath, 'utf8');

    assert.ok(modalHtml.includes('id="mhc_concierge_modal_title"'), 'modal must contain #mhc_concierge_modal_title');
    assert.ok(modalHtml.includes('id="mhc_header_ruleset_toggle"'), 'modal must contain #mhc_header_ruleset_toggle');
    assert.ok(modalHtml.includes('data-ruleset="pbta"'), 'ruleset switcher must contain data-ruleset="pbta"');
    assert.ok(modalHtml.includes('data-ruleset="fae"'), 'ruleset switcher must contain data-ruleset="fae"');
    assert.ok(modalHtml.includes('id="mhc_deck_engine_title"'), 'system card must contain #mhc_deck_engine_title');
});

describe('Stage 2: Quick Start Party Override, Footer All-Pools, CYOA Pool Disambiguation & FAE Memo Initialization', () => {
    test('1. buildFaeQuickStartInstructions does NOT output PARTY OVERRIDE and enforces negative bold header mandate', () => {
        const withParty = buildFaeQuickStartInstructions('osr_dungeon', 'Lou', 'Lou and his friends enter the sewers underneath the city');
        assert.ok(!withParty.includes('PARTY OVERRIDE'), 'Must NOT include party override when customNotes mentions friends (instant action focuses on protagonist)');
        assert.ok(withParty.includes('NEVER wrap the character name or header line in markdown bold (**)'), 'Must include bold header prohibition');
        assert.ok(withParty.includes('NAME: Lou.'), 'Must mention Lou in name line');
        assert.ok(withParty.includes('Torch & Supplies'), 'Must list OSR pools in Quick Start instructions');
        assert.ok(withParty.includes('secondary pools formatted as "((BARBLUE)) Resolve: 6/6" or "((BARGOLD)) Torch & Supplies: 6/6"'));
        assert.ok(withParty.includes('Companion: Name (Role — detail)'), 'Must mention companion format in Positive Tags prompt');
        assert.ok(withParty.includes('Companion: Brother Marcus'), 'Must list Brother Marcus in OSR dungeon snippet');

        const solo = buildFaeQuickStartInstructions('osr_dungeon', 'Lou', 'Lou wanders into the crypt alone');
        assert.ok(!solo.includes('PARTY OVERRIDE'), 'Must NOT include party override when solo');
        assert.ok(solo.includes('NEVER wrap the character name or header line in markdown bold (**)'));
    });

    test('2. buildPbtAQuickStartInstructions does NOT output PARTY OVERRIDE and enforces negative bold header mandate', () => {
        const withParty = buildPbtAQuickStartInstructions('fantasy', 'Aelion', 'Aelion and his party explore the forgotten ruins');
        assert.ok(!withParty.includes('PARTY OVERRIDE'), 'Must NOT include party override when customNotes mentions party (instant action focuses on protagonist)');
        assert.ok(withParty.includes('NEVER wrap the character name or header line in markdown bold (**)'), 'Must include bold header prohibition');
        assert.ok(withParty.includes('NAME: Aelion.'), 'Must mention Aelion in name line');

        const solo = buildPbtAQuickStartInstructions('fantasy', 'Aelion', 'Aelion infiltrates the castle alone');
        assert.ok(!solo.includes('PARTY OVERRIDE'), 'Must NOT include party override when solo');
        assert.ok(solo.includes('NEVER wrap the character name or header line in markdown bold (**)'));
    });

    test('3. buildFaeFooterContent formats all active pools for multi-pool genres and enforces positive 2-line footer', () => {
        const osrFooter = buildFaeFooterContent('osr_dungeon');
        assert.ok(osrFooter.includes('*(Health: [current]/[max]) | (Resolve: [current]/[max]) | (Torch & Supplies: [current]/[max]) | (Scenes: [current]/[target]) | (Location: [Site Name, Current Area])*'), 'Must format all 3 OSR pools in footer template');
        assert.ok(osrFooter.includes('ALWAYS end every narrative message (including turns after a tool call, right above <choices>) with these exact two italicized lines:'), 'Must include positive instruction');
        assert.ok(osrFooter.includes('there MUST be a blank line between the status footer and <choices>'), 'Must enforce blank line before choices in FAE footer template');
        assert.ok(!osrFooter.includes('STRICT FOOTER RULE: NEVER output "Level X"'), 'Must remove negative D&D rule');

        // Custom pools override
        const customFooter = buildFaeFooterContent('custom', {
            pools: {
                chi: { label: 'Chi' },
                honor: { label: 'Honor' },
            },
        });
        assert.ok(customFooter.includes('*(Chi: [current]/[max]) | (Honor: [current]/[max]) | (Scenes: [current]/[target]) | (Location: [Site Name, Current Area])*'));
    });

    test('4. buildFaeCyoaPrompt includes CRITICAL BRACKET RULE and specifies active Resource Pools', () => {
        const cyoaOsr = buildFaeCyoaPrompt('osr_dungeon');
        assert.ok(cyoaOsr.includes('CRITICAL BRACKET RULE:'), 'Must include CRITICAL BRACKET RULE');
        assert.ok(cyoaOsr.includes('Health, Resolve, Torch & Supplies'), 'Must enumerate all 3 OSR pools in bracket rule');
        assert.ok(cyoaOsr.includes('There MUST be a blank line (\n\n) between the two-line italicized status/location footer and the <choices> block'), 'Must enforce blank line before choices in FAE CYOA prompt');
        assert.ok(cyoaOsr.includes('— [Health | +Trap-Wise]'), 'Must provide proper Style B pipe tag example');
        assert.ok(!cyoaOsr.includes('[Stepping-Stone:'), 'Must not contain legacy Stepping-Stone jargon');
    });

    test('5. buildCyoaPrompt dynamically extracts active pool names from memo and includes CRITICAL BRACKET RULE', () => {
        const osrMemo = `[LOCATION]
Sewers
[/LOCATION]

[CHARACTER]
Lou (The Sellsword): 10/10 HP | Pool: Health (10/10) | Scenes: 0/4 | XP: 0/4
((BAR:purple)) Resolve: 8/8 (Zero Debuff: Panicked | Recovery: Rest)
((BAR:orange)) Torch & Supplies: 6/6 (Zero Debuff: Plunged in Darkness | Recovery: Resupply)
FAE Knobs: Flee Grace: ON | Shift: +0 | Overflow: scar_and_ko
((PILLS)) Positive Tags: Shield-Bearer (defense), Sewer-Wise (navigation)
((PILLS)) Scars & Debuffs: None
Status: Healthy
[/CHARACTER]`;

        const { systemPrompt } = buildCyoaPrompt({
            narrative: 'A giant rat lunges from the dark slime water!',
            memo: osrMemo,
            isPbta: false,
            isFae: true,
            rpgSettings: { faeGenre: 'osr_dungeon' },
        });

        assert.ok(systemPrompt.includes('CRITICAL BRACKET RULE:'), 'Prompt must include CRITICAL BRACKET RULE');
        assert.ok(systemPrompt.includes('Health, Resolve, Torch & Supplies'), 'Prompt must resolve active pool names from memo');
        assert.ok(systemPrompt.includes('NEVER put a Positive Tag name in place of the Pool name!'));
        assert.ok(systemPrompt.includes('[Health | +Trap-Wise]'));
        assert.ok(!systemPrompt.includes('[Stepping-Stone:'));
    });

    test('6. formatInitialFaeMemo with companion NPCs, maps, and factions folds companions into [CHARACTER] Positive Tags without emitting [PARTY]', () => {
        const dossier = {
            genreKey: 'osr_dungeon',
            config: { partyMode: 'party' },
            theKick: { startingLocation: 'The Sunken Catacombs' },
            protagonist: {
                name: 'Lou',
                archetype: 'The Sellsword',
                positiveTags: ['Iron Grip (grappling)', 'Shield Wall (defense)'],
                negativeTags: [],
            },
            npcs: [
                {
                    name: 'Bran',
                    role: 'companion',
                    archetype: 'Torchbearer',
                    appearance: 'Lanky youth clutching a sputtering oil lantern',
                    positiveTags: ['Keen Eyed (spotting traps)'],
                    boons: ['Oil Flasks (3 Uses)'],
                },
                {
                    name: 'Gargoyle Guard',
                    role: 'enemy',
                },
            ],
            maps: [
                { site: 'The Sunken Catacombs', threat: 'HIGH' },
            ],
            factions: [
                {
                    name: 'The Guild of Delvers',
                    standing: 'Friendly',
                    agenda: 'Retrieve the lost sigil',
                },
            ],
            worldRules: {
                customModule: {
                    tag: 'TORCH_CLOCK',
                    label: 'Torch Clock',
                    sampleContent: 'Rounds remaining: 6',
                },
            },
        };

        const memo = formatInitialFaeMemo(dossier);

        // Verify Location
        assert.ok(memo.includes('[LOCATION]\nThe Sunken Catacombs\n[/LOCATION]'), 'Must format location from dossier');

        // Verify Character
        assert.ok(memo.includes('[CHARACTER]'), 'Must include [CHARACTER]');
        assert.ok(memo.includes('Lou (The Sellsword): 10/10 HP | Pool: Health (10/10)'), 'Must format protagonist with OSR pool stats');
        assert.ok(memo.includes('((BARBLUE)) Resolve: 6/6'), 'Must include secondary Resolve bar');
        assert.ok(memo.includes('((BARGOLD)) Torch & Supplies: 6/6'), 'Must include secondary Torch & Supplies bar');
        assert.ok(memo.includes('Companion: Bran (Torchbearer)'), 'Must fold companion into protagonist Positive Tags in [CHARACTER]');

        // Verify Zero-Bookkeeping: companions fold into [CHARACTER] Positive Tags, never [PARTY]
        assert.ok(!memo.includes('[PARTY]'), 'FAE initial memo must NOT emit a [PARTY] block');
        assert.ok(!memo.includes('Gargoyle Guard'), 'Must exclude non-companion NPCs from [CHARACTER]');

        // Verify Dungeon
        assert.ok(memo.includes('[DUNGEON]\nActive Site: The Sunken Catacombs\nThreat: HIGH\n[/DUNGEON]'), 'Must include [DUNGEON] block');

        // Verify Factions
        assert.ok(memo.includes('[FACTIONS]'), 'Must include [FACTIONS] block');
        assert.ok(memo.includes('((PILLS)) The Guild of Delvers: (+) Friendly (Standing), Agenda (Retrieve the lost sigil)'), 'Must format faction with standing pill');

        // Verify Custom Module
        assert.ok(memo.includes('[TORCH_CLOCK]\nRounds remaining: 6\n[/TORCH_CLOCK]'), 'Must include custom module block');

        // Verify Combat inactive
        assert.ok(memo.includes('[COMBAT]\nActive: false\n[/COMBAT]'), 'Must initialize combat inactive');
    });

    test('7. formatInitialFaeMemo in solo mode omits [PARTY] block', () => {
        const soloDossier = {
            genreKey: 'osr_dungeon',
            config: { partyMode: 'solo' },
            protagonist: {
                name: 'Lou',
                archetype: 'The Sellsword',
            },
            npcs: [
                { name: 'Bran', role: 'companion' },
            ],
        };

        const memo = formatInitialFaeMemo(soloDossier);
        assert.ok(!memo.includes('[PARTY]'), 'Must NOT include [PARTY] when partyMode is solo');
        assert.ok(!memo.includes('Bran'));
        assert.ok(memo.includes('[COMBAT]\nActive: false\n[/COMBAT]'));
    });

    test('7b. formatInitialFaeMemo with dossier.party in duo mode folds party members into [CHARACTER] Positive Tags without emitting [PARTY]', () => {
        const duoDossier = {
            genreKey: 'osr_dungeon',
            config: { partyMode: 'duo' },
            protagonist: {
                name: 'Lou',
                archetype: 'The Sellsword',
                positiveTags: ['Shield Wall (defense)'],
            },
            party: [
                { name: 'Sister Valeria', role: 'Companion', archetype: 'Cleric' },
            ],
        };

        const memo = formatInitialFaeMemo(duoDossier);
        assert.ok(memo.includes('Companion: Sister Valeria (Cleric)'), 'Must fold dossier.party member into [CHARACTER] Positive Tags');
        assert.ok(!memo.includes('[PARTY]'), 'Must NOT emit [PARTY] block in FAE duo mode');
    });

    test('8. formatInitialFaeMemo does not duplicate companion if already present in positive_tags', () => {
        const dossier = {
            genreKey: 'osr_dungeon',
            config: { partyMode: 'party' },
            protagonist: {
                name: 'Lou',
                archetype: 'The Sellsword',
                positiveTags: ['Companion: Bran (Torchbearer)', 'Shield Wall (defense)'],
            },
            npcs: [
                { name: 'Bran', role: 'companion', archetype: 'Torchbearer' },
            ],
        };
        const memo = formatInitialFaeMemo(dossier);
        const charBlockMatch = memo.match(/\[CHARACTER\][\s\S]*?\[\/CHARACTER\]/);
        const charTags = charBlockMatch ? charBlockMatch[0] : '';
        const charMatches = charTags.match(/Companion:\s*Bran/gi) || [];
        assert.equal(charMatches.length, 1, 'Companion must only appear once in [CHARACTER] Positive Tags');
    });
});

describe('FAE Heroic Domains & Concierge Integration', () => {
    test('1. createEmptyDossier sets heroicTier and heroicDomain based on genre skeleton', () => {
        const osrDossier = createEmptyDossier('fae', 'osr_dungeon');
        assert.equal(osrDossier.config.heroicTier, true);
        assert.equal(osrDossier.config.knobs.heroic_tier, true);
        assert.equal(osrDossier.protagonist.heroicDomain, 'Spellblade [short-range blink and arcane ward-breaking]');

        const cosmicDossier = createEmptyDossier('fae', 'cosmic_horror');
        assert.equal(cosmicDossier.config.heroicTier, false);
        assert.equal(cosmicDossier.config.knobs.heroic_tier, false);
        assert.equal(cosmicDossier.protagonist.heroicDomain, '');
    });

    test('2. applyDossierUpdates parses heroic_tier in [CONFIG] and heroic_domain in [PROTAGONIST]', () => {
        const baseDossier = createEmptyDossier('fae', 'cosmic_horror');
        const updateText = `
[UPDATE_DOSSIER]
summary: Activating heroic tier and domain
ruleset: fae
system: cosmic_horror

[CONFIG]
heroic_tier: true
[/CONFIG]

[PROTAGONIST]
name: Jessica
playbook: The Occultist
heroic_domain: Arch-Mage [elemental conjuration and warding]
positive_tags: Ward Crafter (protective runes), Fast Reflexes (dodging)
[/PROTAGONIST]
[/UPDATE_DOSSIER]
`;
        const result = applyDossierUpdates(updateText, baseDossier);
        assert.ok(result.success);
        assert.equal(result.updatedDossier.config.heroicTier, true);
        assert.equal(result.updatedDossier.config.knobs.heroic_tier, true);
        assert.equal(result.updatedDossier.protagonist.heroicDomain, 'Arch-Mage [elemental conjuration and warding]');

        const contextStr = formatDossierForContext(result.updatedDossier);
        assert.ok(contextStr.includes('heroic_tier=on'));
        assert.ok(contextStr.includes('heroic_domain: Arch-Mage [elemental conjuration and warding]'));
    });

    test('3. serializeDossierToMarkdown and parseMarkdownToDossier roundtrip preserves Heroic Tier and Domain', () => {
        const heroicDossier = createEmptyDossier('fae', 'osr_dungeon');
        heroicDossier.meta.title = 'The Lost Tombs';
        heroicDossier.protagonist.name = 'Valeria';
        heroicDossier.protagonist.playbook = 'Spellblade';
        heroicDossier.protagonist.heroicDomain = 'Spellblade [short-range blink and arcane ward-breaking]';

        const md = serializeDossierToMarkdown(heroicDossier);
        assert.ok(md.includes('Heroic: ON'), 'Markdown must serialize Heroic: ON in FAE Knobs');
        assert.ok(md.includes('* **Heroic Domain:** Spellblade [short-range blink and arcane ward-breaking]'), 'Markdown must serialize Heroic Domain');

        const parsed = parseMarkdownToDossier(md);
        assert.ok(parsed, 'Parsed dossier must not be null');
        assert.equal(parsed.config.heroicTier, true);
        assert.equal(parsed.config.knobs.heroic_tier, true);
        assert.equal(parsed.protagonist.heroicDomain, 'Spellblade [short-range blink and arcane ward-breaking]');

        // Non-heroic dossier roundtrip
        const nonHeroic = createEmptyDossier('fae', 'cosmic_horror');
        nonHeroic.meta.title = 'Shadows Over Innsmouth';
        nonHeroic.protagonist.name = 'Arthur';
        const mdNonHeroic = serializeDossierToMarkdown(nonHeroic);
        assert.ok(!mdNonHeroic.includes('Heroic: ON'));
        assert.ok(!mdNonHeroic.includes('Heroic Domain:'));

        const parsedNonHeroic = parseMarkdownToDossier(mdNonHeroic);
        assert.ok(parsedNonHeroic);
        assert.equal(parsedNonHeroic.config.heroicTier, false);
        assert.equal(parsedNonHeroic.protagonist.heroicDomain, null);
    });

    test('4. concierge-modal.html contains heroic dial button, tempo dial button, and protagonist heroic domain elements', () => {
        const modalHtmlPath = path.resolve(__dirname, '../concierge-modal.html');
        const modalHtml = fs.readFileSync(modalHtmlPath, 'utf8');

        assert.ok(modalHtml.includes('id="mhc_dial_heroic_btn"'), 'Modal must contain #mhc_dial_heroic_btn');
        assert.ok(modalHtml.includes('id="mhc_dial_tempo_btn"'), 'Modal must contain #mhc_dial_tempo_btn');
        assert.ok(modalHtml.includes('id="mhc_deck_char_heroic_domain"'), 'Modal must contain #mhc_deck_char_heroic_domain');
        assert.ok(modalHtml.includes('id="mhc_deck_char_heroic_domain_text"'), 'Modal must contain #mhc_deck_char_heroic_domain_text');
    });

    test('5. FAE Pacing Triad Action Tempo & 4-Line Encounter roundtrip in Dossier and Markdown', () => {
        const dossier = createEmptyDossier('fae', 'osr_dungeon');
        assert.equal(dossier.config.actionTempo, 'gritty_default');
        assert.equal(dossier.config.knobs.action_tempo, 'gritty_default');

        // Apply update with custom tempo and 4-line encounter
        const updateText = `
[UPDATE_DOSSIER]
[CONFIG]
action_tempo: slow_burn
flee_grace_toggle: false
base_attrition_shift: 0
overflow_default: lethal
[/CONFIG]

[MONSTER]
name: Goblin Cliff-Ambush
threat_level: 2
layers: 2/2
pools_at_risk: Health, Resolve
pressures: Crossbow Volleys (Health), Mocking War-Chants (Resolve)
instinct: To pin intruders in the canyon bottleneck and wear them down from high ground
status: Entrenched
leverage_barriers: [1. High Ground Crossbows] [2. Boss Shield-Wall]
full_finish_triggers: Scale the cliff or push through with heavy shields
[/MONSTER]
[/UPDATE_DOSSIER]
`;
        const res = applyDossierUpdates(updateText, dossier);
        const updated = res.updatedDossier;
        assert.equal(updated.config.actionTempo, 'slow_burn');
        assert.equal(updated.config.knobs.action_tempo, 'slow_burn');
        assert.equal(updated.monsters.length, 1);
        const m = updated.monsters[0];
        assert.equal(m.name, 'Goblin Cliff-Ambush');
        assert.equal(m.instinct, 'To pin intruders in the canyon bottleneck and wear them down from high ground');
        assert.equal(m.status, 'Entrenched');

        // Markdown roundtrip
        const md = serializeDossierToMarkdown(updated);
        assert.ok(md.includes('* **Action Tempo:** slow_burn'));
        assert.ok(md.includes('* **Instinct:** To pin intruders in the canyon bottleneck'));
        assert.ok(md.includes('* **Status:** Entrenched'));

        const parsed = parseMarkdownToDossier(md);
        assert.equal(parsed.config.actionTempo, 'slow_burn');
        assert.equal(parsed.config.knobs?.action_tempo, 'slow_burn');
        assert.equal(parsed.monsters.length, 1);
        assert.equal(parsed.monsters[0].instinct, 'To pin intruders in the canyon bottleneck and wear them down from high ground');
        assert.equal(parsed.monsters[0].status, 'Entrenched');
    });

    test('FAE Concierge: Empty Dossier defaults & healAndNormalizeDossier moves isolation', () => {
        // 1. Empty dossier defaults
        const faeDossier = createEmptyDossier('fae');
        assert.equal(faeDossier.meta.ruleset, 'fae');
        assert.equal(faeDossier.config.partyMode, 'solo', 'FAE empty dossier must default partyMode to solo');
        assert.equal(faeDossier.config.relationships, false, 'FAE empty dossier must default relationships to false');
        assert.deepEqual(faeDossier.protagonist.startingMoves, [], 'FAE protagonist startingMoves must default to empty');

        const pbtaDossier = createEmptyDossier('pbta');
        assert.equal(pbtaDossier.meta.ruleset, 'pbta');
        assert.equal(pbtaDossier.config.partyMode, 'squad', 'PbtA empty dossier must default partyMode to squad');
        assert.equal(pbtaDossier.config.relationships, true, 'PbtA empty dossier must default relationships to true');

        // 2. healAndNormalizeDossier moves isolation
        faeDossier.protagonist.positiveTags = ['Quick Reflexes', 'Trenchcoat'];
        const healedFae = healAndNormalizeDossier(faeDossier);
        assert.deepEqual(healedFae.protagonist.startingMoves, [], 'healAndNormalizeDossier must not alias startingMoves from positiveTags in FAE');

        // 3. healAndNormalizeDossier purges moves if present in raw FAE object
        const taintedFae = createEmptyDossier('fae');
        taintedFae.protagonist.startingMoves = ['Hack & Slash', 'Volley'];
        const cleansedFae = healAndNormalizeDossier(taintedFae);
        assert.deepEqual(cleansedFae.protagonist.startingMoves, [], 'healAndNormalizeDossier must clear startingMoves in FAE');

        // 4. PbtA startingMoves remain populated
        const healedPbta = healAndNormalizeDossier(pbtaDossier);
        assert.ok(healedPbta.protagonist.startingMoves.length >= 2, 'PbtA startingMoves must be populated');

        // 5. applyDossierUpdates ignores moves in FAE
        const updateWithMoves = `
[UPDATE_DOSSIER]
[PROTAGONIST]
name: Jack
moves:
- Hack & Slash (roll +Might)
- Defy Danger (roll +Agility)
positive_tags: Gunsmith (Pistol maintenance)
[/PROTAGONIST]
[/UPDATE_DOSSIER]
`;
        const res = applyDossierUpdates(updateWithMoves, createEmptyDossier('fae'));
        assert.deepEqual(res.updatedDossier.protagonist.startingMoves, [], 'applyDossierUpdates must not accept moves for FAE protagonist');
        assert.ok(res.updatedDossier.protagonist.positiveTags.some(t => t.includes('Gunsmith')));
    });

    test('FAE Concierge: Critic Prompt 5-point rubric & context routing', () => {
        // 1. buildFaeConciergeCriticPrompt content
        const faeCritic = buildFaeConciergeCriticPrompt();
        assert.ok(faeCritic.includes('FAE Blueprint Judge & Story Editor'));
        assert.ok(faeCritic.includes('5-Point FAE Campaign Design Rubric'));
        assert.ok(faeCritic.includes('1. **Setting & Tone Cohesion'));
        assert.ok(faeCritic.includes('2. **FAE Encounter Anatomy & Adversary Design'));
        assert.ok(faeCritic.includes('3. **Resource Pools & Calibration Knobs'));
        assert.ok(faeCritic.includes('4. **Positive Tags, Scars, Companions & Gender'));
        assert.ok(faeCritic.includes('5. **The Kick\'s Immediate Crucible'));
        assert.ok(faeCritic.includes('threat_level'));
        assert.ok(faeCritic.includes('leverage_barriers'));
        assert.ok(faeCritic.includes('zero_debuff'));
        assert.ok(faeCritic.includes('Trait [context]'));
        assert.ok(faeCritic.includes('Companion Tag & Matching NPC Card Audit'), 'FAE critic rubric #4 must audit companion matching');
        assert.ok(faeCritic.includes('Explicit Character Gender Audit'), 'FAE critic rubric #4 must audit character gender');
        assert.ok(faeCritic.includes('[DOSSIER_CRITIQUE]'));

        // PbtA purge check forbids PbtA moves/dice
        assert.ok(faeCritic.includes('MANDATORY PURGE CHECK (NO PBTA / NO D&D)'));
        assert.ok(!faeCritic.includes('+2, +1, +1, 0, -1'), 'FAE Critic must not mention PbtA stat array');
        assert.ok(!faeCritic.includes('10+ full hit'), 'FAE Critic must not require 10+ hit outcomes');

        // 2. buildConciergeCriticPrompt (PbtA) unchanged
        const pbtaCritic = buildConciergeCriticPrompt();
        assert.ok(pbtaCritic.includes('PbtA Blueprint Judge & Story Editor'));
        assert.ok(pbtaCritic.includes('5-Point PbtA Campaign Design Rubric'));
        assert.ok(pbtaCritic.includes('+2, +1, +1, 0, -1'));
        assert.ok(pbtaCritic.includes('10+ full hit / 7–9 mixed hit'));

        // 3. buildConciergeCriticContext routing
        const faeDossier = createEmptyDossier('fae');
        const faeCriticCtx = buildConciergeCriticContext(faeDossier, 'Explore the sunken ruins');
        assert.ok(faeCriticCtx.includes('FAE Blueprint Judge'));
        assert.ok(!faeCriticCtx.includes('PbtA Blueprint Judge'));

        const pbtaDossier = createEmptyDossier('pbta');
        const pbtaCriticCtx = buildConciergeCriticContext(pbtaDossier, 'Explore the dungeon');
        assert.ok(pbtaCriticCtx.includes('PbtA Blueprint Judge'));
        assert.ok(!pbtaCriticCtx.includes('FAE Blueprint Judge'));
    });

    test('FAE Concierge: Talker Prompt GM guidance & context routing', () => {
        // 1. buildFaeConciergeTalkerPrompt content
        const faeTalker = buildFaeConciergeTalkerPrompt();
        assert.ok(faeTalker.includes('FAE Concierge'));
        assert.ok(faeTalker.includes('4dF Attrition Ladder'));
        assert.ok(faeTalker.includes('Resource Pools & Breaking Point'));
        assert.ok(faeTalker.includes('Positive Tags & Scars (Trait Qualification)'));
        assert.ok(faeTalker.includes('Encounters, Threat & Pressures'));
        assert.ok(faeTalker.includes('Zero-Bookkeeping Companions'));

        // Purity: no PbtA moves, 2d6 scale, doom tracks in rules philosophy
        assert.ok(!faeTalker.includes('Protagonist Moves'), 'FAE Talker must not mention Protagonist Moves');
        assert.ok(!faeTalker.includes('The 2d6 Scale:'), 'FAE Talker must not use 2d6 Scale');
        assert.ok(!faeTalker.includes('+2, +1, +1, 0, -1'), 'FAE Talker must not mention PbtA stat array');
        assert.ok(!faeTalker.includes('Soft vs. Hard Moves'), 'FAE Talker must not mention Soft vs Hard moves');

        // 2. buildConciergeTalkerPrompt (PbtA) unchanged
        const pbtaTalker = buildConciergeTalkerPrompt();
        assert.ok(pbtaTalker.includes('PbtA Concierge'));
        assert.ok(pbtaTalker.includes('The 2d6 Scale'));
        assert.ok(pbtaTalker.includes('+2, +1, +1, 0, -1'));

        // 3. buildConciergeTalkerContext routing
        const faeDossier = createEmptyDossier('fae');
        const faeTalkerCtx = buildConciergeTalkerContext(faeDossier, ['Initialized']);
        assert.ok(faeTalkerCtx.includes('FAE Concierge'));
        assert.ok(!faeTalkerCtx.includes('PbtA Concierge'));

        const pbtaDossier = createEmptyDossier('pbta');
        const pbtaTalkerCtx = buildConciergeTalkerContext(pbtaDossier, ['Initialized']);
        assert.ok(pbtaTalkerCtx.includes('PbtA Concierge'));
        assert.ok(!pbtaTalkerCtx.includes('FAE Concierge'));
    });

    test('FAE Concierge: Builder Prompt Name Diversity, Companion Dual-Representation & Explicit Gender Directives', () => {
        const builderPrompt = buildFaeConciergeBuilderPrompt();
        assert.ok(builderPrompt.includes('role: Companion'), 'FAE builder prompt example role should include Companion');
        assert.ok(
            builderPrompt.includes('Companion Dual-Representation Directive'),
            'FAE builder prompt must include Companion Dual-Representation Directive'
        );
        assert.ok(
            builderPrompt.includes('Explicit Character Gender Directive'),
            'FAE builder prompt must include Explicit Character Gender Directive'
        );

        // Name Diversity & Unique Placeholders Directive
        assert.ok(builderPrompt.includes('### 📇 Name Diversity & Unique Placeholders Directive:'), 'Must include Name Diversity Directive');
        assert.ok(/Silas,\s*Vance,\s*Elidor,\s*Lyra,\s*Aurelia,\s*Malachi,\s*Thorne/i.test(builderPrompt), 'Must forbid cliché default names');
        assert.ok(builderPrompt.includes('name: [[NAME:protagonist]]'), 'Syntax example must require [[NAME:protagonist]]');
        assert.ok(builderPrompt.includes('Companion: [[NAME:companion]] (Field Medic)'), 'Syntax example must require companion tag in protagonist');
        assert.ok(builderPrompt.includes('name: [[NAME:companion]]'), 'Syntax example must require [[NAME:companion]] for matching NPC card');
        assert.ok(builderPrompt.includes('gender: male'), 'Syntax example must include explicit gender for protagonist');
        assert.ok(builderPrompt.includes('gender: female'), 'Syntax example must include explicit gender for companion');
        assert.ok(builderPrompt.includes('name: [[NAME:adversary]]'), 'Syntax example must require [[NAME:adversary]]');

        // Pure FAE phrasing in examples (no D&D advantage leak)
        assert.ok(!builderPrompt.includes('Grants [+] Advantage when assisting'), 'Must eliminate mechanical advantage leak');
        assert.ok(!builderPrompt.includes('Grants [+] Advantage when assisting'), 'Must eliminate mechanical advantage leak');

        // [KICK] block in syntax template
        assert.ok(builderPrompt.includes('[KICK]'), 'FAE builder prompt must include [KICK] block in syntax template');
        assert.ok(builderPrompt.includes('starting_location: Starting Location Name'), 'FAE builder prompt must include starting_location in [KICK] template');
        assert.ok(builderPrompt.includes('crisis: Imminent crisis or pressure confronting the protagonist'), 'FAE builder prompt must include crisis in [KICK] template');
        assert.ok(builderPrompt.includes('opening_prompt: In media res opening scene dropping the protagonist into the crucible'), 'FAE builder prompt must include opening_prompt in [KICK] template');

        // Proactive Scaffolding & Delta Rules
        assert.ok(builderPrompt.includes('### 🏗️ Proactive Scaffolding & Delta Rules:'), 'FAE builder prompt must include Proactive Scaffolding & Delta Rules');
        assert.ok(builderPrompt.includes('On Turn 1 initial scaffold: proactively generate [CONTEMPLATION], [CONFIG], [PROTAGONIST], 1 [FACTION], 1 [MONSTER], 1 [MAP], and [KICK]'), 'FAE builder prompt must include Turn 1 scaffolding mandate');
        assert.ok(/NEVER re-emit `\[\[NAME:protagonist\]\]` or entity name placeholders if the entity already exists in \[CURRENT_LIVE_BLUEPRINT\]/i.test(builderPrompt), 'FAE builder prompt must forbid re-emitting name placeholders on follow-up turns');

        // Monster anatomy guidelines & template
        assert.ok(builderPrompt.includes('leverage_barriers MUST use individual bracket formatting: `[1. ...] [2. ...]`'), 'FAE builder prompt must instruct bracket formatting for leverage_barriers');
        assert.ok(builderPrompt.includes('mapping barrier location and protective function to target layer/pool'), 'FAE builder prompt must instruct layer/pool mapping');
        assert.ok(builderPrompt.includes('full_finish_triggers is MANDATORY for every adversary and defines the Bypass vs Total finish tradeoff'), 'FAE builder prompt must instruct full_finish_triggers requirement');
        assert.ok(builderPrompt.includes('Bypass: Spend 2 Supplies & Traps to barricade the ward door (1 turn) | Total: Crack both armor layers and reduce Health to 0 to permanently destroy core'), 'FAE builder prompt template must showcase Bypass vs Total tradeoff syntax with mechanical thresholds');
        assert.ok(builderPrompt.includes('DO NOT output a `conditions:` field in [PROTAGONIST]'), 'FAE builder prompt must forbid conditions in protagonist');
        assert.ok(builderPrompt.includes('must present an immediate dilemma defining a pre-roll attrition pressure'), 'FAE builder prompt must instruct pre-roll attrition pressure in opening prompt');
        assert.ok(builderPrompt.includes('title: Evocative 2-4 word campaign title'), 'FAE builder prompt must include title directive in template');
        assert.ok(builderPrompt.includes('Trait [situational constraint / when...]'), 'FAE builder prompt must instruct Trait [constraint] format');
    });

    test('FAE Concierge: NameRAG placeholder resolution for [[NAME:companion]] in positive_tags and look', async () => {
        const faeBlueprint = `[UPDATE_DOSSIER]
summary: Initial Arkham delve
ruleset: fae
system: cosmic_horror
tone: Eldritch investigative noir
premise: Tracking ritual murders in Arkham sanitarium

[PROTAGONIST]
name: [[NAME:protagonist]]
playbook: The Alienist
positive_tags: Steady Hand (Pistol training), Quiet (Moving silently), Companion: [[NAME:companion]] (Field Medic), Trenchcoat
negative_tags: (-) Paranoia (Prone to seeing watchers in mirrors)
pools: Health: 8/8 | Sanity: 8/8
[/PROTAGONIST]

[NPC]
name: [[NAME:ally]]
role: Contact
look: Pragmatic doctor with bloodstained apron
moves_or_boons: Tactical Support (Provides Fictional Leverage to stabilize wounded allies or reduce recovery strain)
[/NPC]

[MONSTER]
name: [[NAME:adversary]]
threat_level: 2
layers: 2/2
pools_at_risk: Health, Sanity
[/MONSTER]
[/UPDATE_DOSSIER]`;

        // 1. Context extraction check
        const compCtx = extractContextForPlaceholder(faeBlueprint, '[[NAME:companion]]');
        assert.equal(compCtx.blockType, 'COMPANION', 'Companion placeholder in positive_tags must yield COMPANION blockType');
        assert.ok(compCtx.contextSummary.includes('Field Medic'), 'Companion context summary must capture the (Field Medic) role');

        const allyCtx = extractContextForPlaceholder(faeBlueprint, '[[NAME:ally]]');
        assert.equal(allyCtx.blockType, 'NPC', 'Ally placeholder must yield NPC blockType');
        assert.ok(allyCtx.contextSummary.includes('Pragmatic doctor'), 'Ally context summary must capture look description');

        // 2. Full resolution round-trip (using fallback/offline or mock)
        const res = await resolveDossierNamePlaceholders(faeBlueprint, {
            meta: { systemKey: 'cosmic_horror', ruleset: 'fae' },
        }, { returnDetails: true });

        assert.ok(!res.text.includes('[[NAME:'), 'All [[NAME:...]] tokens must be replaced');
        assert.ok(/Companion:\s+[A-Za-z\s'-]+\s+\(Field Medic\)/.test(res.text), 'Companion placeholder must be replaced with a concrete name');
        assert.ok(/\[NPC\]\s*\n\s*name:\s+[A-Za-z\s'-]+/.test(res.text), 'Ally placeholder must be replaced with a concrete name');
        assert.ok(/\[MONSTER\]\s*\n\s*name:\s+[A-Za-z\s'-]+/.test(res.text), 'Adversary placeholder must be replaced with a concrete name');

        // 3. Dossier parsing round-trip
        const dossier = createEmptyDossier('fae', 'cosmic_horror');
        const { updatedDossier } = applyDossierUpdates(res.text, dossier);
        assert.ok(updatedDossier.protagonist.name && !updatedDossier.protagonist.name.includes('[[NAME:'));
        const compTag = updatedDossier.protagonist.positiveTags.find(t => t.startsWith('Companion:'));
        assert.ok(compTag, 'Dossier protagonist positiveTags must contain resolved Companion tag');
        assert.ok(!compTag.includes('[[NAME:'), 'Companion tag must have placeholder resolved');
        assert.ok(compTag.includes('(Field Medic)'), 'Companion tag must preserve the (Field Medic) role');
    });

    test('FAE Concierge: NameRAG placeholder preservation on edit turns preserves existing protagonist and companion names', async () => {
        const existingDossier = {
            meta: { systemKey: 'cosmic_horror', ruleset: 'fae' },
            protagonist: {
                name: 'Rigden Ward',
                positiveTags: ['Companion: Silas (Field Medic)', 'Steady Hand (Pistol)'],
            },
            npcs: [],
            monsters: [],
        };

        const editTurnBlueprint = `[UPDATE_DOSSIER]
summary: Added an adversary encounter
[PROTAGONIST]
name: [[NAME:protagonist]]
positive_tags: Companion: [[NAME:companion]] (Field Medic), Steady Hand (Pistol)
[/PROTAGONIST]
[MONSTER]
name: [[NAME:adversary]]
threat_level: 2
[/MONSTER]
[/UPDATE_DOSSIER]`;

        const res = await resolveDossierNamePlaceholders(editTurnBlueprint, existingDossier, { returnDetails: true });

        // Must preserve established protagonist name
        assert.ok(res.text.includes('name: Rigden Ward'), 'Must preserve existing protagonist name "Rigden Ward" instead of re-rolling');
        assert.ok(!res.text.includes('[[NAME:protagonist]]'), 'Placeholder [[NAME:protagonist]] must be resolved');

        // Must preserve established companion name
        assert.ok(res.text.includes('Companion: Silas (Field Medic)'), 'Must preserve existing companion name "Silas" instead of re-rolling');
        assert.ok(!res.text.includes('[[NAME:companion]]'), 'Placeholder [[NAME:companion]] must be resolved');

        // Must resolve adversary to a new non-colliding name
        assert.ok(/\[MONSTER\]\s*\n\s*name:\s+[A-Za-z\s'-]+/.test(res.text), 'Adversary must resolve to a valid name');
        assert.ok(!res.text.includes('[[NAME:adversary]]'), 'Adversary placeholder must be resolved');

        // Resolution metadata sources
        const protoRes = res.resolutions.find(r => r.placeholder === '[[NAME:protagonist]]');
        assert.equal(protoRes?.source, 'Existing Dossier (Preserved)', 'Protagonist resolution source must be Existing Dossier (Preserved)');
        assert.equal(protoRes?.selectedName, 'Rigden Ward');

        const compRes = res.resolutions.find(r => r.placeholder === '[[NAME:companion]]');
        assert.equal(compRes?.source, 'Existing Dossier (Preserved)', 'Companion resolution source must be Existing Dossier (Preserved)');
        assert.equal(compRes?.selectedName, 'Silas');

        // Unstarted / initial turns with "Unnamed Adventurer" must resolve to a new name
        const initialDossier = {
            meta: { systemKey: 'cosmic_horror', ruleset: 'fae' },
            protagonist: {
                name: 'Unnamed Adventurer',
                positiveTags: [],
            },
        };
        const initialTurnBlueprint = `[UPDATE_DOSSIER]
[PROTAGONIST]
name: [[NAME:protagonist]]
[/PROTAGONIST]
[/UPDATE_DOSSIER]`;
        const initialRes = await resolveDossierNamePlaceholders(initialTurnBlueprint, initialDossier, { returnDetails: true });
        assert.notEqual(initialRes.resolutions[0]?.selectedName, 'Unnamed Adventurer', 'Initial turn must resolve new name rather than keeping Unnamed Adventurer');
        assert.notEqual(initialRes.resolutions[0]?.source, 'Existing Dossier (Preserved)');
    });

    test('FAE Concierge: Refiner context & draft storage key isolation', () => {
        // 1. Refiner context routing
        const faeDossier = createEmptyDossier('fae');
        const faeRefinerCtx = buildConciergeRefinerContext(faeDossier, [], {
            weaknesses: ['Thin encounter barriers'],
            directives: ['Enrich leverage barriers'],
        });
        assert.ok(faeRefinerCtx.includes('FAE Blueprint Builder'));
        assert.ok(faeRefinerCtx.includes('Enrich leverage barriers'));

        // 2. Draft storage key isolation
        assert.equal(getDraftStorageKey('fae'), 'mhc_concierge_draft_fae');
        assert.equal(getDraftStorageKey('pbta'), 'mhc_concierge_draft_pbta');
        assert.equal(getDraftStorageKey('dnd5e'), 'mhc_concierge_draft_dnd5e');
        assert.equal(getDraftStorageKey(null), 'mhc_concierge_draft_pbta');
    });

    test('FAE Pure Freeform (No Choices) Dial & Footer Purity', () => {
        const cartridge = buildFaeCartridge('osr_dungeon', { config: { playstyle: 'freeform' } });

        // CYOA_mode must be false in syspromptModules
        assert.equal(cartridge.payload.syspromptModules.CYOA_mode, false, 'CYOA_mode must be false in freeform mode');
        assert.equal(cartridge.payload.cyoaConfig.useCustomPrompt, false, 'useCustomPrompt must be false in freeform mode');
        assert.equal(cartridge.payload.cyoaConfig.useButtonTags, false, 'useButtonTags must be false in freeform mode');
        assert.equal(cartridge.payload.cyoaConfig.useXmlTag, false, 'useXmlTag must be false in freeform mode');
        assert.equal(cartridge.payload.cyoaConfig.playstyle, 'freeform', 'playstyle must be freeform in cyoaConfig');

        // Footer in freeform mode must NOT mention choices or <choices>
        const freeformFooter = buildFaeFooterContent('osr_dungeon', { config: { playstyle: 'freeform' } });
        assert.ok(!freeformFooter.includes('<choices>'), 'Freeform footer must not mention <choices>');
        assert.ok(!freeformFooter.includes('above <choices>'), 'Freeform footer must not instruct narrator right above <choices>');
        assert.ok(freeformFooter.includes('Do NOT append any choices, buttons, or tactical options'), 'Freeform footer must instruct narrator not to append choices');

        // Footer in CYOA mode MUST mention subfooter <choices>
        const cyoaFooter = buildFaeFooterContent('osr_dungeon', { config: { playstyle: 'cyoa_5' } });
        assert.ok(cyoaFooter.includes('<choices>'), 'CYOA footer must include <choices> subfooter guidance');
    });

    test('sanitizeHeroicDomain strips invented mechanics and preserves narrative scope', () => {
        const invented = 'Legend [1. Auto-succeed on one Pressure roll per session when shielding the innocent or negate one layer depletion from the Body pool; 2. +1 to Pressure rolls when rallying the broken on ancestral ground]';
        const cleaned = sanitizeHeroicDomain(invented);
        assert.equal(cleaned, 'Legend [shielding the innocent, rallying the broken on ancestral ground]');

        // Valid pure narrative scope is preserved untouched
        const pure = 'Spellblade [short-range blink and arcane ward-breaking]';
        assert.equal(sanitizeHeroicDomain(pure), pure);

        // Blank/none/parenthetical LLM sentinel cases
        assert.equal(sanitizeHeroicDomain('none'), '');
        assert.equal(sanitizeHeroicDomain('(none — heroic_tier is false)'), '');
        assert.equal(sanitizeHeroicDomain('none (heroic_tier is false)'), '');
        assert.equal(sanitizeHeroicDomain('(N/A)'), '');
        assert.equal(sanitizeHeroicDomain(''), '');
        assert.equal(sanitizeHeroicDomain(null), '');
    });

    test('CONC-036: formatInitialFaeMemo with cyberpunk_noir genre and 3 custom protagonist pools omits Body pool', () => {
        const dossier = {
            meta: { ruleset: 'fae', systemKey: 'cyberpunk_noir' },
            protagonist: {
                name: 'Vex',
                archetype: 'Netrunner',
                positiveTags: ['Deck Jacked (neural intrusion)'],
                pools: {
                    health: { label: 'Health', current: 8, max: 8, barColor: 'green', recovery: 'rest', zero_debuff: 'Wounded', on_overflow: 'scar_and_ko' },
                    resolve: { label: 'Resolve', current: 6, max: 6, barColor: 'purple', recovery: 'breather', zero_debuff: 'Shaken', on_overflow: 'redirect:health' },
                    supplies: { label: 'Supplies', current: 5, max: 5, barColor: 'amber', recovery: 'resupply', zero_debuff: 'Out of Gear', on_overflow: 'scar_and_ko' },
                },
            },
        };
        const memo = formatInitialFaeMemo(dossier);
        assert.ok(memo.includes('Pool: Health (8/8)'), 'Must use Health as primary pool');
        assert.ok(memo.includes('Resolve: 6/6'), 'Must include Resolve pool');
        assert.ok(memo.includes('Supplies: 5/5'), 'Must include Supplies pool');
        assert.ok(!/\bBody:\s*\d+\/\d+/i.test(memo) && !memo.includes('Pool: Body'), 'Must NOT leak cyberpunk_noir Body pool as a 4th pool');
    });
});
