/**
 * concierge-npc-format.js — MultiHog Companion
 *
 * Translates PbtA Concierge dossier NPCs / monsters into the main MultiHog
 * extension's native NPC `[CORE]` layout so the Router can protect and patch
 * their fields (Body, Worn Equipment, Combat Profile, ...).
 *
 * The section *names* are read from the main extension's live settings
 * (`npcCoreSections`) at runtime, keyed by their stable section ids. If the
 * main extension renames or removes a section, we follow it instead of
 * hard-coding headers; if it can't be loaded we fall back to the stock names.
 * No main-extension file is modified.
 */

import { formatSpeciesWithGender } from './concierge-pc-format.js';
import { stripResolvedNameTokensInText } from './namerag-hooks.js';

/** Stock section ids → fallback names (mirrors main's DEFAULT_NPC_SECTIONS). */
const FALLBACK_SECTION_NAMES = {
    sec_species: 'Species',
    sec_body: 'Body',
    sec_equipment: 'Worn Equipment',
    sec_personality: 'Personality',
    sec_background: 'Brief Background',
    sec_habits: 'Habits/Behaviors',
    sec_strengths: 'Strengths',
    sec_flaws: 'Flaws',
    sec_combat_profile: 'Combat Profile',
};

/**
 * Resolve the main extension's NPC core section names, keyed by section id.
 * A missing key means the user removed that section in main — callers skip it.
 * @returns {Promise<Record<string,string>>}
 */
export async function loadMainNpcSectionNames() {
    try {
        const stateMgr = await import('../SillyTavern-MultihogDnDFramework/state-manager.js');
        const schema = await import('../SillyTavern-MultihogDnDFramework/src/state/schema-sections.js');
        const settings = typeof stateMgr.getSettings === 'function' ? stateMgr.getSettings() : null;
        const custom = settings?.npcCoreSections;
        const sections = (Array.isArray(custom) && custom.length > 0) ? custom : schema.DEFAULT_NPC_SECTIONS;
        if (!Array.isArray(sections) || !sections.length) return { ...FALLBACK_SECTION_NAMES };
        const out = {};
        for (const sec of sections) {
            if (sec?.id && sec?.name) out[sec.id] = String(sec.name);
        }
        return Object.keys(out).length ? out : { ...FALLBACK_SECTION_NAMES };
    } catch (err) {
        console.warn('[PbtA Concierge] Could not read main NPC sections; using stock names:', err);
        return { ...FALLBACK_SECTION_NAMES };
    }
}

/** Split on commas that are not inside parentheses (so "Move (a, b), Move2" → 2 items). */
export function splitTopLevelCommas(text) {
    const out = [];
    let depth = 0;
    let cur = '';
    for (const ch of String(text || '')) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        if ((ch === ',' || ch === ';') && depth === 0) {
            if (cur.trim()) out.push(cur.trim());
            cur = '';
        } else {
            cur += ch;
        }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

function bullets(items) {
    return items.map(i => `- ${i}`).join('\n');
}

function normalizeMonsterListField(raw, splitArrow = false) {
    if (Array.isArray(raw)) {
        return raw.map(v => stripResolvedNameTokensInText(String(v ?? '')).trim()).filter(Boolean);
    }
    if (typeof raw === 'string' && raw.trim()) {
        const parts = splitArrow
            ? raw.split(/\s*(?:→|->|,|;)\s*/)
            : splitTopLevelCommas(raw);
        return parts.map(v => stripResolvedNameTokensInText(String(v ?? '')).trim()).filter(Boolean);
    }
    return [];
}

export { FALLBACK_SECTION_NAMES };

/**
 * Assemble `[CORE]` from {sectionId: text}, skipping empty values and any
 * section the main extension no longer defines.
 */
function assembleCore(fields, names = FALLBACK_SECTION_NAMES) {
    const effectiveNames = names || FALLBACK_SECTION_NAMES;
    const lines = [];
    for (const [id, text] of Object.entries(fields)) {
        const raw = String(text || '');
        const label = effectiveNames[id];
        if (!raw.trim() || !label) continue;
        // Bullet lists start with "\n" and sit on their own lines under the header.
        lines.push(raw.startsWith('\n') ? `${label}:${raw.trimEnd()}` : `${label}: ${raw.trim()}`);
    }
    return lines.length ? `[CORE]\n${lines.join('\n')}\n[/CORE]` : '';
}

const NPC_PLACEHOLDER_PATTERN = /^(?:unknown|not\s+established|unspecified|none(?:\s+specified)?|n\/a|tbd|placeholder|\.{2,}|—|-)$/i;

/**
 * Strip empty or weak-model placeholder strings (e.g. "Unknown", "unspecified")
 * so placeholders never leak into persistent `[CORE]` NPC identity sections.
 * @param {string} value
 * @returns {string}
 */
export function sanitizeNpcTraitValue(value) {
    const trimmed = String(value ?? '').trim();
    if (!trimmed || NPC_PLACEHOLDER_PATTERN.test(trimmed)) return '';
    return trimmed;
}

/**
 * Build the lorebook / library content for a dossier NPC.
 * Campaign-specific facts (relationship, notes) live OUTSIDE [CORE] — main
 * keeps those out of the protected identity block.
 * @param {object} npc Dossier NPC
 * @param {Record<string,string>} [names] From {@link loadMainNpcSectionNames}
 * @returns {{ core: string, full: string }}
 */
export function buildNpcEntryContent(npc, names = FALLBACK_SECTION_NAMES) {
    const cleanMoves = sanitizeNpcTraitValue(npc.movesOrBoons);
    const moves = splitTopLevelCommas(cleanMoves)
        .map(sanitizeNpcTraitValue)
        .filter(Boolean)
        .map(m => `Move/Boon — ${m}`);
    const rawStrengths = splitTopLevelCommas(sanitizeNpcTraitValue(npc.strengths))
        .map(sanitizeNpcTraitValue)
        .filter(Boolean);

    const seenStrengths = new Set();
    const combinedStrengths = [];
    for (const item of [...rawStrengths, ...moves]) {
        const key = item.toLowerCase();
        if (seenStrengths.has(key)) continue;
        seenStrengths.add(key);
        combinedStrengths.push(item);
    }

    const rawFlaws = splitTopLevelCommas(sanitizeNpcTraitValue(npc.flaws))
        .map(sanitizeNpcTraitValue)
        .filter(Boolean);
    const cleanBackground = sanitizeNpcTraitValue(npc.background);
    const background = [npc.role ? `${npc.role}.` : '', cleanBackground]
        .filter(Boolean).join(' ').trim();

    const speciesVal = formatSpeciesWithGender(npc.species, npc.gender);

    const core = assembleCore({
        sec_species: speciesVal,
        sec_body: sanitizeNpcTraitValue(npc.appearance),
        sec_equipment: sanitizeNpcTraitValue(npc.equipment),
        sec_personality: sanitizeNpcTraitValue(npc.demeanor),
        sec_background: background,
        sec_habits: sanitizeNpcTraitValue(npc.habits),
        sec_strengths: combinedStrengths.length ? `\n${bullets(combinedStrengths)}` : '',
        sec_flaws: rawFlaws.length ? `\n${bullets(rawFlaws)}` : '',
    }, names);

    const chronicle = [
        npc.relationship ? `Relationship: ${npc.relationship}` : '',
        npc.notes ? `Notes: ${npc.notes}` : '',
    ].filter(Boolean).join('\n');

    const cleanCore = stripResolvedNameTokensInText(core);
    const cleanFull = chronicle ? stripResolvedNameTokensInText(`${core}\n${chronicle}`) : cleanCore;
    return { core: cleanCore, full: cleanFull };
}

/**
 * Build the lorebook / library content for an adversary (PbtA monster or FAE threat entity).
 * Handles both PbtA adversaries and FAE threat entities based on ruleset or monster attributes.
 *
 * @param {object} monster Dossier adversary / monster
 * @param {Record<string,string>} [names] From {@link loadMainNpcSectionNames}
 * @param {object|string} [options={}] Options object or ruleset string ('pbta' | 'fae')
 * @returns {{ core: string, full: string }}
 */
export function buildMonsterEntryContent(monster, names = FALLBACK_SECTION_NAMES, options = {}) {
    const monsterName = stripResolvedNameTokensInText(String(monster?.name || '')).trim() || 'Adversary';
    const ruleset = (typeof options === 'string' ? options : options?.ruleset)
        || monster?.ruleset
        || ((monster?.threatLevel !== undefined || monster?.threat !== undefined || monster?.instinct || monster?.pressures || monster?.poolsAtRisk) ? 'fae' : (monster?.cr !== undefined || monster?.challenge !== undefined || (monster?.hp?.max && monster?.ac) ? 'dnd5e' : 'pbta'));

    if (ruleset === 'dnd5e') {
        const hpMax = Math.max(1, parseInt(monster.hp?.max ?? (typeof monster.hp === 'string' && monster.hp.includes('/') ? monster.hp.split('/')[1] : monster.hp), 10) || 15);
        const hpCur = Math.max(0, parseInt(monster.hp?.current ?? (typeof monster.hp === 'string' && monster.hp.includes('/') ? monster.hp.split('/')[0] : hpMax), 10));
        const ac = parseInt(monster.ac, 10) || 12;
        const cr = monster.cr || monster.challenge || '1/2';
        const attacks = normalizeMonsterListField(monster.attacks ?? monster.actions);
        const status = monster.status ? monster.status.trim() : (hpCur < hpMax ? '(-) Wounded' : 'Healthy');

        const combatLines = [
            `${monsterName}: ${hpCur}/${hpMax} HP | AC: ${ac} | CR: ${cr}`,
            attacks.length ? `((PILLS)) Attacks: ${attacks.join(', ')}` : '',
            monster.weakness && monster.weakness !== 'Unknown' ? `((PILLS)) Weakness: ${monster.weakness}` : '',
            `Status: ${status}`,
        ].filter(Boolean);

        const core = stripResolvedNameTokensInText(assembleCore({
            sec_background: monster.notes ? `D&D 5e adversary. ${monster.notes}` : 'D&D 5e adversary.',
            sec_strengths: attacks.length ? `\n${bullets(attacks)}` : '',
            sec_flaws: monster.weakness && monster.weakness !== 'Unknown' ? `\n${bullets([monster.weakness])}` : '',
            sec_combat_profile: `\n${combatLines.join('\n')}`,
        }, names));

        return { core, full: core };
    }

    if (ruleset === 'fae') {
        const rawLayers = Math.max(1, parseInt(monster.layers ?? monster.barriers ?? monster.harm?.max ?? (typeof monster.harm === 'string' && monster.harm.includes('/') ? monster.harm.split('/')[1] : monster.harm), 10) || 2);
        const curLayers = Math.max(0, parseInt(monster.currentLayers ?? monster.currentHarm ?? monster.harm?.current ?? (typeof monster.harm === 'string' && monster.harm.includes('/') ? monster.harm.split('/')[0] : 0), 10) || 0);
        const curHp = Math.max(0, rawLayers - curLayers);
        const threatLevel = Math.max(1, Math.min(4, parseInt(monster.threatLevel ?? monster.threat, 10) || 2));
        const threatLabels = { 1: 'Minor', 2: 'Moderate', 3: 'Formidable', 4: 'Extreme' };
        const threatLabel = threatLabels[threatLevel] || 'Moderate';

        const pools = Array.isArray(monster.poolsAtRisk) && monster.poolsAtRisk.length > 0
            ? monster.poolsAtRisk.join(', ')
            : (monster.pools || 'Body, Mind');

        const pressures = normalizeMonsterListField(monster.pressures);
        const instinct = monster.instinct ? monster.instinct.trim() : '';
        const weakness = monster.weakness && monster.weakness !== 'Unknown' ? monster.weakness.trim() : '';
        const barriers = normalizeMonsterListField(monster.leverageBarriers);
        const status = monster.status ? monster.status.trim() : (curLayers > 0 ? '(-) Wounded' : 'Healthy');

        const combatLines = [
            `${monsterName}: ${curHp}/${rawLayers} HP | Threat: ${threatLevel} (${threatLabel}) | Pools: ${pools}`,
            pressures.length ? `((PILLS)) Pressures: ${pressures.join(', ')}` : '',
            instinct ? `Instinct: ${instinct}` : '',
            weakness ? `((PILLS)) Leverage: ${weakness}` : '',
            barriers.length ? `((PILLS)) Barriers: ${barriers.join('; ')}` : '',
            `Status: ${status}`,
        ].filter(Boolean);

        const strengthsList = [
            ...pressures.map(p => `Pressure — ${p}`),
            ...(instinct ? [`Instinct — ${instinct}`] : []),
        ];

        const flawsList = [
            ...(weakness ? [weakness] : []),
            ...(barriers.map(b => `Barrier — ${b}`)),
        ];

        const core = stripResolvedNameTokensInText(assembleCore({
            sec_background: monster.notes ? `FAE threat entity. ${monster.notes}` : 'FAE threat entity.',
            sec_strengths: strengthsList.length ? `\n${bullets(strengthsList)}` : '',
            sec_flaws: flawsList.length ? `\n${bullets(flawsList)}` : '',
            sec_combat_profile: `\n${combatLines.join('\n')}`,
        }, names));

        return { core, full: core };
    }

    // Default: PbtA adversary
    const attacks = normalizeMonsterListField(monster.attacks ?? monster.actions);
    const doom = normalizeMonsterListField(monster.impendingDoom, true);
    const harmMax = Math.max(1, parseInt(monster.harm?.max ?? (typeof monster.harm === 'string' && monster.harm.includes('/') ? monster.harm.split('/')[1] : monster.harm), 10) || 4);
    const harmCur = Math.max(0, parseInt(monster.currentHarm ?? monster.harm?.current ?? (typeof monster.harm === 'string' && monster.harm.includes('/') ? monster.harm.split('/')[0] : 0), 10) || 0);
    const curHp = Math.max(0, harmMax - harmCur);
    const status = monster.status ? monster.status.trim() : (harmCur > 0 ? '(-) Wounded' : 'Healthy');

    // Main's combatant parser (combat-persistence.js) and Enemies panel only recognize
    // "Name: cur/max HP ..." headers, so PbtA adversaries carry a redundant HP token that
    // descends in tandem with Harm — the same workaround the [PARTY] block uses.
    const combatLines = [
        `${monsterName}: ${curHp}/${harmMax} HP | Harm: ${harmCur}/${harmMax} | Armor: ${parseInt(monster.armor, 10) || 0}`,
        attacks.length ? `((PILLS)) Attacks: ${attacks.join(', ')}` : '',
        monster.weakness && monster.weakness !== 'Unknown' ? `((PILLS)) Weakness: ${monster.weakness}` : '',
        doom.length ? `Countdown: ${doom.join(' → ')}` : '',
        `Status: ${status}`,
    ].filter(Boolean);

    const core = stripResolvedNameTokensInText(assembleCore({
        sec_background: monster.notes ? `PbtA adversary. ${monster.notes}` : 'PbtA adversary.',
        sec_strengths: attacks.length ? `\n${bullets(attacks)}` : '',
        sec_flaws: monster.weakness && monster.weakness !== 'Unknown' ? `\n${bullets([monster.weakness])}` : '',
        sec_combat_profile: `\n${combatLines.join('\n')}`,
    }, names));

    return { core, full: core };
}

/** Lorebook trigger keys: full name + first name. Never the role (too generic). */
export function buildNpcKeys(name) {
    const clean = stripResolvedNameTokensInText(String(name || '')).trim();
    const first = clean.split(/\s+/)[0];
    const keys = [clean];
    if (first && first !== clean) keys.push(first);
    return keys.filter(Boolean);
}
