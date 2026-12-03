/**
 * concierge-pc-format.js — MultiHog Companion
 *
 * Formats PbtA Concierge protagonist data into the main MultiHog extension's
 * native Player Character card format (`DEFAULT_PC_SECTIONS`).
 *
 * Ensures that when the user opens the "Full PC Card" in Campaign Records,
 * all 8 sections (Species, Body, Worn Equipment, Personality, Background,
 * Habits & Behaviors, Strengths, Flaws) render with their dedicated badges,
 * icons, and colors, and allows the Lorebook Router's `applyPcCoreUpdate` to
 * reliably locate and patch `Body` and `Worn Equipment` during play.
 */

import { stripResolvedNameTokensInText } from './namerag-hooks.js';

/** Stock section ids → fallback names (mirrors main's DEFAULT_PC_SECTIONS). */
export const FALLBACK_PC_SECTION_NAMES = {
    sec_species: 'Species',
    sec_body: 'Body',
    sec_equipment: 'Worn Equipment',
    sec_personality: 'Personality',
    sec_background: 'Background',
    sec_habits: 'Habits & Behaviors',
    sec_strengths: 'Strengths',
    sec_flaws: 'Flaws',
};

/**
 * Resolve the main extension's PC core section names, keyed by section id.
 * Reads live settings (`pcCoreSections`) at runtime, falling back to stock names.
 * @returns {Promise<Record<string, string>>}
 */
export async function loadMainPcSectionNames() {
    try {
        const stateMgr = await import('../SillyTavern-MultihogDnDFramework/state-manager.js');
        const schema = await import('../SillyTavern-MultihogDnDFramework/src/state/schema-sections.js');
        const settings = typeof stateMgr.getSettings === 'function' ? stateMgr.getSettings() : null;
        const custom = settings?.pcCoreSections;
        const sections = (Array.isArray(custom) && custom.length > 0) ? custom : schema.DEFAULT_PC_SECTIONS;
        if (!Array.isArray(sections) || !sections.length) return { ...FALLBACK_PC_SECTION_NAMES };
        const out = {};
        for (const sec of sections) {
            if (sec?.id && sec?.name) out[sec.id] = String(sec.name);
        }
        return Object.keys(out).length ? out : { ...FALLBACK_PC_SECTION_NAMES };
    } catch (err) {
        console.warn('[PbtA Concierge] Could not read main PC sections; using stock names:', err);
        return { ...FALLBACK_PC_SECTION_NAMES };
    }
}

/** Formats an array of strings into a markdown bullet list. */
function bullets(items) {
    return items.map(i => `- ${i}`).join('\n');
}

/**
 * If text already contains labeled sections (e.g. `Species:`, `Body:`),
 * extracts them into a key-value map keyed by lowercase label.
 * @param {string} text
 * @returns {Record<string, string>}
 */
function extractExistingSections(text) {
    if (!text || typeof text !== 'string') return {};
    const lines = text.split('\n');
    const sections = {};
    let currentKey = null;
    let currentLines = [];

    const headerRegex = /^([A-Za-z0-9 &\/]+?)\s*:\s*(.*)$/;

    for (const rawLine of lines) {
        const match = rawLine.match(headerRegex);
        if (match && !rawLine.startsWith('- ') && !rawLine.startsWith('* ')) {
            if (currentKey) {
                sections[currentKey] = currentLines.join('\n').trim();
            }
            currentKey = match[1].trim().toLowerCase();
            currentLines = match[2].trim() ? [match[2].trim()] : [];
        } else if (currentKey) {
            currentLines.push(rawLine);
        }
    }
    if (currentKey) {
        sections[currentKey] = currentLines.join('\n').trim();
    }
    return sections;
}

/**
 * Formats species and gender into MultiHog's canonical Species field format (sec_species).
 * MultiHog combines species/race, subtype, and gender into Species (e.g. "Human (Female)"),
 * which powers the 🧬 Species badge and card list synopses.
 *
 * @param {string} species
 * @param {string} [gender]
 * @returns {string}
 */
export function formatSpeciesWithGender(species, gender) {
    const cleanSp = (species || '').trim();
    const cleanG = (gender || '').trim();
    if (!cleanG || /^(?:none|unspecified|unknown|n\/a)$/i.test(cleanG)) {
        return cleanSp || 'Human';
    }
    const capG = cleanG.charAt(0).toUpperCase() + cleanG.slice(1);
    if (!cleanSp) {
        return `Human (${capG})`;
    }
    if (new RegExp(`\\b${cleanG}\\b`, 'i').test(cleanSp)) {
        return cleanSp;
    }
    return `${cleanSp} (${capG})`;
}

/**
 * Builds a fully structured Player Character bio string adhering to MultiHog's
 * `DEFAULT_PC_SECTIONS`.
 *
 * @param {object} p Protagonist object from PbtaCampaignDossier
 * @param {Record<string, string>} [names] Section names keyed by section ID
 * @param {object|string} [options={}] Options object or ruleset string ('pbta' | 'fae')
 * @returns {string} Fully structured PC bio string
 */
export function buildPlayerCardBio(p = {}, names = FALLBACK_PC_SECTION_NAMES, options = {}) {
    if (!p || typeof p !== 'object') return '';
    const n = names || FALLBACK_PC_SECTION_NAMES;
    const ruleset = (typeof options === 'string' ? options : options?.ruleset)
        || p?.ruleset
        || ((p?.positiveTags || p?.positive_tags || p?.heroicDomain || p?.heroic_domain) ? 'fae' : (p?.hitDie || p?.class ? 'dnd5e' : 'pbta'));
    const isFae = ruleset === 'fae';
    const isDnd = ruleset === 'dnd5e';

    // Check if protagonist.bio is already pre-structured with section headers
    const existing = extractExistingSections(p.bio || '');

    // 1. Species (weave gender into sec_species per MultiHog framework contract)
    const speciesLabel = n.sec_species || 'Species';
    const rawSpecies = existing['species']
        || p.species
        || (p.playbook ? `Human, ${p.playbook}` : 'Human');
    const speciesVal = formatSpeciesWithGender(rawSpecies, p.gender);

    // 2. Body / Appearance
    const bodyLabel = n.sec_body || 'Body';
    const bodyFallback = isFae
        ? `A focused presence adapting to the demands of the ${p.playbook || p.archetype || 'survivor'}.`
        : `A focused and observant presence matching the ${p.playbook || 'wanderer'} playbook.`;
    const bodyVal = existing['body']
        || existing['appearance']
        || existing['appearance/species']
        || p.appearance
        || p.body
        || bodyFallback;

    // 3. Worn Equipment
    const equipLabel = n.sec_equipment || 'Worn Equipment';
    let rawEquip = existing['worn equipment']
        || existing['equipment']
        || existing['gear']
        || p.equipment
        || p.gear;
    if (Array.isArray(rawEquip)) rawEquip = rawEquip.join(', ');
    let equipVal = rawEquip || 'Standard traveling gear and personal essentials.';
    if (isFae && typeof equipVal === 'string') {
        // Cleanse accidental PbtA harm annotations from FAE equipment
        equipVal = equipVal.replace(/\s*\(\s*\d+\s*Harm\s*\)/gi, '');
    }

    // 4. Personality
    const persLabel = n.sec_personality || 'Personality';
    const persVal = existing['personality']
        || existing['demeanor']
        || p.personality
        || p.demeanor
        || 'Driven, alert, and determined to see matters through.';

    // 5. Background
    const bgLabel = n.sec_background || 'Background';
    let bgVal = existing['background']
        || existing['brief background']
        || p.background
        || p.backstory
        || (p.bio && !Object.keys(existing).length ? p.bio : null)
        || `A seasoned ${p.playbook || p.archetype || 'adventurer'} navigating dangerous terrain.`;

    // 6. Habits & Behaviors
    const habitsLabel = n.sec_habits || 'Habits & Behaviors';
    const habitsVal = existing['habits & behaviors']
        || existing['habits/behaviors']
        || existing['habits']
        || existing['behaviors']
        || p.habits
        || 'Measured and alert, keeping a close eye on the surroundings.';

    // 7. Strengths (Moves for PbtA, Positive Tags & Heroic Domain for FAE)
    const strLabel = n.sec_strengths || 'Strengths';
    let strVal = existing['strengths'];
    if (!strVal) {
        if (isFae) {
            const posTags = Array.isArray(p.positiveTags) && p.positiveTags.length
                ? p.positiveTags
                : (Array.isArray(p.positive_tags) ? p.positive_tags : []);
            const strengthsItems = [];
            if (p.heroicDomain || p.heroic_domain) {
                strengthsItems.push(`Heroic Domain: ${p.heroicDomain || p.heroic_domain}`);
            }
            for (const t of posTags) {
                strengthsItems.push(`+ Tag: ${t}`);
            }
            if (strengthsItems.length) {
                strVal = `\n${bullets(strengthsItems)}`;
            } else {
                strVal = '\n- Resilient and adaptable under pressure.';
            }
        } else if (isDnd) {
            const feats = Array.isArray(p.features) ? p.features : [];
            const abs = Array.isArray(p.abilities) ? p.abilities : [];
            const all = [...feats, ...abs];
            if (all.length) {
                strVal = `\n${bullets(all)}`;
            } else {
                strVal = '\n- Resilient and adaptable adventurer.';
            }
        } else {
            const moves = Array.isArray(p.startingMoves) && p.startingMoves.length
                ? p.startingMoves
                : (Array.isArray(p.moves) ? p.moves : []);
            if (moves.length) {
                strVal = `\n${bullets(moves)}`;
            } else {
                strVal = '\n- Resilient and adaptable under pressure.';
            }
        }
    } else if (!strVal.startsWith('\n')) {
        strVal = `\n${strVal}`;
    }

    // 8. Flaws (Conditions for PbtA, Negative Tags for FAE)
    const flawsLabel = n.sec_flaws || 'Flaws';
    let flawsVal = existing['flaws'];
    if (!flawsVal) {
        if (isFae) {
            const negTags = Array.isArray(p.negativeTags) && p.negativeTags.length
                ? p.negativeTags
                : (Array.isArray(p.negative_tags) ? p.negative_tags : []);
            const conds = Array.isArray(p.conditions) && p.conditions.length
                ? p.conditions
                : (p.conditions ? [p.conditions] : (p.flaws ? (Array.isArray(p.flaws) ? p.flaws : [p.flaws]) : []));
            const flawsItems = [
                ...negTags.map(t => `- Tag: ${t}`),
                ...conds,
            ];
            if (flawsItems.length) {
                flawsVal = `\n${bullets(flawsItems)}`;
            } else {
                flawsVal = '\n- Bound by obligations that leave little room for error.';
            }
        } else if (isDnd) {
            const flawsItems = Array.isArray(p.flaws) && p.flaws.length
                ? p.flaws
                : (p.flaw ? [p.flaw] : (Array.isArray(p.conditions) && p.conditions.length ? p.conditions : []));
            if (flawsItems.length) {
                flawsVal = `\n${bullets(flawsItems)}`;
            } else {
                flawsVal = '\n- Bound by heroic code or personal vulnerabilities.';
            }
        } else {
            const conds = Array.isArray(p.conditions) && p.conditions.length
                ? p.conditions
                : (p.conditions ? [p.conditions] : (p.flaws ? (Array.isArray(p.flaws) ? p.flaws : [p.flaws]) : []));
            if (conds.length) {
                flawsVal = `\n${bullets(conds)}`;
            } else {
                flawsVal = '\n- Bound by obligations that leave little room for error.';
            }
        }
    } else if (!flawsVal.startsWith('\n')) {
        flawsVal = `\n${flawsVal}`;
    }

    const sections = [
        `${speciesLabel}: ${speciesVal}`,
        `${bodyLabel}: ${bodyVal}`,
        `${equipLabel}: ${equipVal}`,
        `${persLabel}: ${persVal}`,
        `${bgLabel}: ${bgVal}`,
        `${habitsLabel}: ${habitsVal}`,
        `${strLabel}:${strVal.trimEnd()}`,
        `${flawsLabel}:${flawsVal.trimEnd()}`,
    ];

    return stripResolvedNameTokensInText(sections.join('\n'));
}
