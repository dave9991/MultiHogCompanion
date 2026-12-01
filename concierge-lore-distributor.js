/**
 * concierge-lore-distributor.js — MultiHog Companion
 *
 * Formats and distributes Session Zero Campaign Dossier entities across
 * MultiHog's native modular campaign lorebooks:
 * - {prefix}_NPCs      (Supporting NPCs & Social Rivals)
 * - {prefix}_Bestiary  (Monsters, Packs, Constructs, & Hazards)
 * - {prefix}_Factions  (Factions & Organizations)
 * - {prefix}_Locations (Dungeons, Settlements, & Sites)
 * - {prefix}_Quests    (Starting Crisis / Emergent Quests)
 *
 * This replaces the legacy monolithic `constant: true` dossier injection,
 * allowing MultiHog's Lorebook Agent (Keyring Attention Model) to dynamically
 * activate and rotate context on demand without burning 1,500+ tokens per turn.
 */

import {
    buildNpcEntryContent,
    buildMonsterEntryContent,
    buildNpcKeys,
} from './concierge-npc-format.js';
import { parseResolvedNameToken, stripResolvedNameTokensInText } from './namerag-hooks.js';

/**
 * Extracts clean, deduplicated search keywords from a title or entity name.
 * Strips NameRAG evolution tokens first so resolved names become searchable keys.
 * @param {string} text
 * @returns {string[]}
 */
export function extractCleanKeywords(text) {
    if (!text || typeof text !== 'string') return [];
    const tokenStripped = stripResolvedNameTokensInText(text);
    const clean = tokenStripped.replace(/\[.*?\]/g, '').replace(/[^\w\s'-]/g, ' ').trim();
    if (!clean) return [];

    const keys = new Set();
    keys.add(clean);

    // Add significant multi-word segments if compound
    const words = clean.split(/\s+/).filter(w => w.length > 3);
    for (const w of words) {
        keys.add(w);
    }

    return Array.from(keys).slice(0, 6);
}

/**
 * Formats a faction entry for the campaign's Factions lorebook ({prefix}_Factions).
 * @param {object} faction
 * @returns {{ name: string, comment: string, keys: string[], core: string, full: string }}
 */
export function buildFactionEntry(faction) {
    const cleanName = stripResolvedNameTokensInText(faction?.name || '').trim();
    const standing = stripResolvedNameTokensInText(faction?.standing || 'Neutral').trim() || 'Neutral';
    const agenda = stripResolvedNameTokensInText(faction?.agenda || 'Unstated').trim() || 'Unstated';
    const rawNotes = faction?.notes ? stripResolvedNameTokensInText(String(faction.notes)).trim() : '';
    const notes = rawNotes ? `Notes: ${rawNotes}` : null;

    const core = [
        `[CORE]`,
        `Name: ${cleanName}`,
        `Type: Faction / Organization`,
        `Standing: ${standing}`,
        `Agenda: ${agenda}`,
        ...(notes ? [notes] : []),
        `[/CORE]`,
    ].join('\n');

    const keys = Array.from(new Set([
        cleanName,
        ...extractCleanKeywords(cleanName),
        'faction',
        'organization',
    ])).slice(0, 6);

    return {
        name: cleanName,
        comment: cleanName,
        keys,
        core,
        full: core,
    };
}

/**
 * Formats a location entry for the campaign's Locations lorebook ({prefix}_Locations).
 * @param {object} mapOrLocation
 * @returns {{ name: string, comment: string, keys: string[], core: string, full: string }}
 */
export function buildLocationEntry(mapOrLocation) {
    const site = stripResolvedNameTokensInText(mapOrLocation?.site || mapOrLocation?.name || 'Uncharted Site').trim() || 'Uncharted Site';
    const kind = stripResolvedNameTokensInText(mapOrLocation?.kind || 'INTERIOR').trim() || 'INTERIOR';
    const threat = stripResolvedNameTokensInText(mapOrLocation?.threat || 'MODERATE').trim() || 'MODERATE';
    const rawDesc = mapOrLocation?.briefDescription || mapOrLocation?.prompt || mapOrLocation?.description || 'A notable site in the region.';
    const desc = stripResolvedNameTokensInText(rawDesc).trim() || 'A notable site in the region.';
    const rawEntrance = mapOrLocation?.entrance ? stripResolvedNameTokensInText(String(mapOrLocation.entrance)).trim() : '';
    const entrance = rawEntrance ? `Entrance: ${rawEntrance}` : null;

    const core = [
        `[CORE]`,
        desc,
        `Kind: ${kind}`,
        `Threat: ${threat}`,
        ...(entrance ? [entrance] : []),
        `[/CORE]`,
    ].join('\n');

    const keys = Array.from(new Set([
        site,
        ...extractCleanKeywords(site),
        'location',
        'site',
    ])).slice(0, 6);

    return {
        name: site,
        comment: site,
        keys,
        core,
        full: core,
    };
}

/**
 * Formats the starting crisis into an emergent quest for {prefix}_Quests.
 * @param {object} theKick
 * @param {object} [meta]
 * @returns {{ name: string, comment: string, keys: string[], core: string, full: string }|null}
 */
export function buildStartingQuestEntry(theKick, meta = {}) {
    const crisis = stripResolvedNameTokensInText(theKick?.crisis || theKick?.openingPrompt || '').trim();
    if (!crisis) return null;

    const title = stripResolvedNameTokensInText(meta?.title || 'Starting Incident').trim() || 'Starting Incident';
    const label = `Starting Crisis: ${title}`;

    const core = [
        `[CORE]`,
        `ID: starting_crisis`,
        `TYPE: emergent`,
        `STATUS: ACTIVE`,
        `GIVER: Circumstance @ {{user}}`,
        `PREMISE: ${crisis}`,
        `[/CORE]`,
    ].join('\n');

    const keys = Array.from(new Set([
        'crisis',
        'starting crisis',
        'incident',
        'objective',
        ...extractCleanKeywords(title),
    ])).slice(0, 6);

    return {
        name: label,
        comment: label,
        keys,
        core,
        full: core,
    };
}

const COMMON_STOPWORDS = new Set([
    'a', 'an', 'the', 'and', 'or', 'for', 'nor', 'but', 'so', 'yet',
    'at', 'by', 'in', 'of', 'on', 'to', 'with', 'from', 'into', 'upon',
    'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'no', 'not', 'none', 'neither', 'never', 'without', 'banned', 'against',
    'this', 'that', 'these', 'those', 'their', 'them', 'they', 'our', 'all',
]);

/**
 * Extracts high-signal bi-directional trigger keywords from a World Rule axiom.
 * Captures both replaced mundane concepts (e.g. cars, guns) and their in-world
 * biological/magical counterparts (e.g. beetles, cobras) as well as banned terms.
 *
 * @param {object} axiom
 * @returns {string[]}
 */
export function extractWorldRuleKeywords(axiom) {
    if (!axiom || typeof axiom !== 'object') return [];
    const keys = new Set();

    const normalizeToken = (t) => {
        const lower = t.toLowerCase();
        return (lower.endsWith('s') && lower.length > 3 && !lower.endsWith('ss')) ? lower.slice(0, -1) : lower;
    };

    const extractTokens = (str) => {
        const raw = String(str || '')
            .replace(/[^\w\s'-]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length > 2 && !COMMON_STOPWORDS.has(w.toLowerCase()));
        if (raw.length <= 1) return raw;
        const filtered = raw.filter((w, idx) => idx === raw.length - 1 || !/(?:ed|ing)$/i.test(w));
        return filtered.slice(-2);
    };

    // 1. Title and category
    if (axiom.title) {
        keys.add(axiom.title.trim());
        const titleTokens = extractTokens(axiom.title);
        if (titleTokens.length > 0) keys.add(titleTokens[0].toLowerCase());
    }
    if (axiom.category) {
        const catClean = axiom.category.replace(/_/g, ' ').trim().toLowerCase();
        if (catClean) keys.add(catClean);
    }

    // 2. Substitutions: extract both sides of ->, =>, :, or "for"
    const substitutions = Array.isArray(axiom.substitutions) ? axiom.substitutions : [];
    for (const sub of substitutions) {
        if (!sub || typeof sub !== 'string') continue;

        let leftSide = '';
        let rightSide = '';

        if (/->|=>|→|:| - /i.test(sub)) {
            const parts = sub.split(/->|=>|→|:| - /i);
            leftSide = parts[0]?.trim() || '';
            rightSide = parts.slice(1).join(' ').trim();
        } else if (/\bfor\b/i.test(sub)) {
            // E.g. "animals for cars" -> right is replaced concept ("cars"), left is replacement ("animals")
            const parts = sub.split(/\bfor\b/i);
            rightSide = parts[0]?.trim() || '';
            leftSide = parts[1]?.trim() || '';
        } else {
            leftSide = sub.trim();
        }

        for (const token of extractTokens(leftSide)) {
            keys.add(normalizeToken(token));
        }
        for (const token of extractTokens(rightSide)) {
            keys.add(normalizeToken(token));
        }
    }

    // 3. Negative Constraints: strip leading negatives and extract banned nouns/adjectives
    const negativeConstraints = Array.isArray(axiom.negativeConstraints) ? axiom.negativeConstraints : [];
    for (const nc of negativeConstraints) {
        if (!nc || typeof nc !== 'string') continue;
        const cleaned = nc
            .replace(/^(no|none|never|without|zero|banned)\s*:?\s*/i, '')
            .trim();

        for (const t of extractTokens(cleaned)) {
            keys.add(normalizeToken(t));
        }
    }

    // 4. Setting system anchors (ensure at least 'world rule' is included within the 12-item cap)
    const result = Array.from(keys).filter(Boolean).slice(0, 11);
    if (!result.includes('world rule') && !result.includes('world law')) {
        result.push('world rule');
    }
    return result.slice(0, 12);
}

/**
 * Formats a World Rule axiom into a protected [CORE] World Info entry.
 * Configured with constant: false so it is dynamically pulled by MultiHog's
 * Keyring Attention Model only when relevant keywords appear.
 *
 * @param {object} axiom
 * @returns {{ name: string, comment: string, keys: string[], core: string, full: string }|null}
 */
export function buildWorldRuleEntry(axiom) {
    if (!axiom || typeof axiom !== 'object') return null;
    const rawTitle = stripResolvedNameTokensInText(axiom.title || '').trim();
    const category = stripResolvedNameTokensInText(axiom.category || 'physics').trim();
    const lawText = stripResolvedNameTokensInText(axiom.axiom || '').trim();
    const substitutions = (Array.isArray(axiom.substitutions) ? axiom.substitutions : [])
        .map(s => stripResolvedNameTokensInText(String(s || '')).trim())
        .filter(Boolean);
    const negativeConstraints = (Array.isArray(axiom.negativeConstraints) ? axiom.negativeConstraints : [])
        .map(n => stripResolvedNameTokensInText(String(n || '')).trim())
        .filter(Boolean);
    const architecturalNotes = stripResolvedNameTokensInText(axiom.architecturalNotes || '').trim();

    if (!rawTitle && !lawText && !substitutions.length && !negativeConstraints.length) return null;
    const cleanTitle = rawTitle || 'World Law';

    const subLines = substitutions.length
        ? ['Substitutions:', ...substitutions.map(s => `- ${s}`)]
        : [];
    const negLines = negativeConstraints.length
        ? ['Banned / Impossible:', ...negativeConstraints.map(n => `- ${n}`)]
        : [];
    const archLines = architecturalNotes
        ? [`Infrastructure & Architecture: ${architecturalNotes}`]
        : [];

    const core = [
        `[CORE]`,
        `Name: ${cleanTitle}`,
        `Type: World Axiom (${category.toUpperCase()})`,
        `Axiom: ${lawText || cleanTitle}`,
        ...subLines,
        ...negLines,
        ...archLines,
        `[/CORE]`,
    ].join('\n');

    const keys = extractWorldRuleKeywords({
        ...axiom,
        title: rawTitle,
        category,
        axiom: lawText,
        substitutions,
        negativeConstraints,
    });
    const label = `World Axiom: ${cleanTitle}`;

    return {
        name: label,
        comment: label,
        keys,
        core,
        full: core,
    };
}

/**
 * Formats a Custom HUD Tracker Module into a protected [CORE] World Info entry.
 *
 * @param {object} customModule
 * @returns {{ name: string, comment: string, keys: string[], core: string, full: string }|null}
 */
export function buildCustomModuleLoreEntry(customModule) {
    if (!customModule || typeof customModule !== 'object') return null;
    const rawKey = stripResolvedNameTokensInText(customModule.tag || customModule.fieldKey || '').trim();
    const instruction = stripResolvedNameTokensInText(customModule.instruction || customModule.gmInstruction || '').trim();
    const sample = stripResolvedNameTokensInText(customModule.sampleContent || customModule.sample || '').trim();
    const drivers = stripResolvedNameTokensInText(
        Array.isArray(customModule.drivers)
            ? customModule.drivers.join(', ')
            : (typeof customModule.drivers === 'string' ? customModule.drivers.trim() : ''),
    );

    if (!rawKey && !instruction) return null;
    const fieldKey = rawKey || 'custom';
    const label = stripResolvedNameTokensInText(customModule.label || fieldKey).trim() || fieldKey;

    const coreLines = [
        `[CORE]`,
        `Name: ${label}`,
        `Type: Custom HUD Tracker / Game System`,
        `Field: ${fieldKey}`,
    ];
    if (drivers) coreLines.push(`Drivers: ${drivers}`);
    if (instruction) coreLines.push(`Instruction: ${instruction}`);
    if (sample) coreLines.push(`Format Sample: ${sample}`);
    coreLines.push(`[/CORE]`);
    const core = coreLines.join('\n');

    const keys = Array.from(new Set([
        label.toLowerCase(),
        fieldKey.toLowerCase(),
        ...extractCleanKeywords(label),
        'hud tracker',
        'tracker',
    ])).slice(0, 6);

    const entryLabel = `HUD Tracker: ${label}`;
    return {
        name: entryLabel,
        comment: entryLabel,
        keys,
        core,
        full: core,
    };
}

/**
 * Builds the World Info entry object for the full Campaign Dossier artifact.
 * Configured with `constant: false` so it no longer hogs context on every turn.
 *
 * @param {string} dossierMarkdown
 * @param {number|string} [targetUid]
 * @returns {object}
 */
export function buildDossierWorldInfoEntry(dossierMarkdown, targetUid = null) {
    const uidNum = parseInt(targetUid, 10) || Date.now();
    return {
        uid: uidNum,
        key: ['campaign', 'dossier', 'setting overview', 'blueprint', 'campaign dossier'],
        keysecondary: [],
        comment: 'PbtA Concierge: Campaign Dossier Artifact',
        content: dossierMarkdown,
        constant: false, // Lean context: only pulled when relevant or queried
        selective: false,
        order: 100,
        position: 1, // High priority when active
        disable: false,
    };
}

/**
 * Prepares all entity packages across MultiHog's native modular campaign lorebook categories.
 *
 * @param {object} dossier
 * @param {object} [sectionNames]
 * @returns {{
 *   npcs: Array<{ name: string, core: string, full: string, keys: string[] }>,
 *   bestiary: Array<{ name: string, core: string, full: string, keys: string[] }>,
 *   factions: Array<{ name: string, core: string, full: string, keys: string[] }>,
 *   locations: Array<{ name: string, core: string, full: string, keys: string[] }>,
 *   quests: Array<{ name: string, core: string, full: string, keys: string[] }>,
 *   worldRules: Array<{ name: string, core: string, full: string, keys: string[] }>,
 * }}
 */
/**
 * Merges `dossier.party` and `dossier.npcs` into a single deduplicated list for
 * stock `{prefix}_NPCs` lorebook distribution and relationship initialization.
 * Starting Party members take precedence if a name appears in both arrays.
 * @param {object} [dossier]
 * @returns {Array<object>}
 */
export function getMergedDossierNpcList(dossier = {}) {
    const partyList = Array.isArray(dossier?.party) ? dossier.party : [];
    const npcList = Array.isArray(dossier?.npcs) ? dossier.npcs : [];
    const merged = [];
    const seen = new Set();
    for (const entry of [...partyList, ...npcList]) {
        if (!entry || !entry.name) continue;
        const cleanName = stripResolvedNameTokensInText(parseResolvedNameToken(entry.name).cleanName).trim();
        const key = cleanName.toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        merged.push(entry);
    }
    return merged;
}

export function prepareCampaignLorebookDistributions(dossier, sectionNames = null) {
    if (!dossier || typeof dossier !== 'object') {
        return { npcs: [], bestiary: [], factions: [], locations: [], quests: [], worldRules: [] };
    }

    const npcs = getMergedDossierNpcList(dossier).map(n => {
        const cleanName = stripResolvedNameTokensInText(parseResolvedNameToken(n.name).cleanName).trim();
        return {
            name: cleanName,
            role: stripResolvedNameTokensInText(n.role || '').trim(),
            friendship: n.friendship ?? 0,
            affection: n.affection ?? 0,
            keys: buildNpcKeys(cleanName),
            ...buildNpcEntryContent({ ...n, name: cleanName }, sectionNames),
        };
    }).filter(e => e.name && e.core);

    const monsters = (dossier.monsters || []).map(m => {
        const cleanName = stripResolvedNameTokensInText(parseResolvedNameToken(m.name).cleanName).trim();
        return {
            name: cleanName,
            keys: buildNpcKeys(cleanName),
            ...buildMonsterEntryContent({ ...m, name: cleanName }, sectionNames, { ruleset: dossier?.meta?.ruleset }),
        };
    }).filter(e => e.name && e.core);

    const factions = (dossier.factions || [])
        .map(buildFactionEntry)
        .filter(f => f.name && f.core);

    // Locations from maps array and starting location
    const locationEntries = [];
    const seenLocations = new Set();

    if (Array.isArray(dossier.maps)) {
        for (const m of dossier.maps) {
            const entry = buildLocationEntry(m);
            if (entry.name && !seenLocations.has(entry.name.toLowerCase())) {
                seenLocations.add(entry.name.toLowerCase());
                locationEntries.push(entry);
            }
        }
    }

    if (dossier.theKick?.startingLocation) {
        const startLocName = stripResolvedNameTokensInText(dossier.theKick.startingLocation).trim();
        const cleanTitle = stripResolvedNameTokensInText(dossier.meta?.title || 'the adventure').trim();
        if (startLocName && !seenLocations.has(startLocName.toLowerCase())) {
            seenLocations.add(startLocName.toLowerCase());
            locationEntries.push(buildLocationEntry({
                site: startLocName,
                kind: 'INTERIOR',
                threat: 'LOW',
                briefDescription: `Starting location for ${cleanTitle || 'the adventure'}.`,
            }));
        }
    }

    const questEntries = [];
    const startingQuest = buildStartingQuestEntry(dossier.theKick, dossier.meta);
    if (startingQuest) {
        questEntries.push(startingQuest);
    }

    // World Rules and Custom HUD Module entries
    const worldRuleEntries = [];
    const worldRules = dossier.worldRules || {};
    if (Array.isArray(worldRules.axioms)) {
        for (const ax of worldRules.axioms) {
            const entry = buildWorldRuleEntry(ax);
            if (entry && entry.name && entry.core) {
                worldRuleEntries.push(entry);
            }
        }
    }
    if (worldRules.customModule) {
        const modEntry = buildCustomModuleLoreEntry(worldRules.customModule);
        if (modEntry && modEntry.name && modEntry.core) {
            worldRuleEntries.push(modEntry);
        }
    }

    return {
        npcs,
        bestiary: monsters,
        factions,
        locations: locationEntries,
        quests: questEntries,
        worldRules: worldRuleEntries,
    };
}

/**
 * Formats dossier.monsters into a concise threat context brief for Map Architect,
 * guiding native CREATURE, GROUP, or HAZARD asset placement without pushing monsters
 * into social NPC drawers.
 *
 * @param {object} dossier
 * @returns {string}
 */
export function buildMapThreatBrief(dossier) {
    const monsters = dossier?.monsters;
    if (!Array.isArray(monsters) || monsters.length === 0) return '';

    const items = [];
    for (const m of monsters) {
        if (!m) continue;
        const cleanName = stripResolvedNameTokensInText(parseResolvedNameToken(m.name).cleanName).trim();
        if (!cleanName) continue;

        const detailParts = [];
        if (m.notes && String(m.notes).trim()) {
            detailParts.push(stripResolvedNameTokensInText(String(m.notes)).replace(/\s+/g, ' ').trim().slice(0, 90));
        } else if (Array.isArray(m.attacks) && m.attacks.length) {
            detailParts.push(stripResolvedNameTokensInText(String(m.attacks[0])).replace(/\s+/g, ' ').trim().slice(0, 70));
        } else if (typeof m.attacks === 'string' && m.attacks.trim()) {
            detailParts.push(stripResolvedNameTokensInText(m.attacks).replace(/\s+/g, ' ').trim().slice(0, 70));
        } else if (Array.isArray(m.pressures) && m.pressures.length) {
            detailParts.push(stripResolvedNameTokensInText(String(m.pressures[0])).replace(/\s+/g, ' ').trim().slice(0, 70));
        }

        if (m.weakness && m.weakness !== 'Unknown') {
            detailParts.push(`weakness: ${stripResolvedNameTokensInText(String(m.weakness)).trim().slice(0, 50)}`);
        }

        const itemStr = detailParts.length ? `${cleanName} (${detailParts.join('; ')})` : cleanName;
        items.push(itemStr);
        if (items.length >= 6) break;
    }

    if (!items.length) return '';
    return ` Staged Threats & Hazards (seed as CREATURE, GROUP, or HAZARD assets where appropriate; do not force every threat into the entrance): ${items.join('; ')}.`;
}


/**
 * Builds array of MultiHog {prefix}_Skeleton entry objects directly from a dossier.
 * Adheres to MultiHog's Day 0 Baseline contract:
 * - disable: true
 * - key: []
 * - comment: "FACTION: ...", "LOCATION: ...", "CONFLICT: ..."
 * - content: "[Day 0 Baseline]\n..."
 * - extensions: { rpgCategory: "FAC"|"LOC"|"EVENT", rpgSkeleton: true }
 *
 * @param {object} dossier
 * @returns {Array<object>}
 */
export function buildWorldSkeletonEntries(dossier) {
    if (!dossier || typeof dossier !== 'object') return [];
    const entries = [];

    // Factions -> FAC
    const factions = dossier.factions || [];
    for (const f of factions) {
        const cleanName = stripResolvedNameTokensInText(f.name || '').trim();
        if (!cleanName) continue;
        const standing = stripResolvedNameTokensInText(f.standing || 'Neutral').trim() || 'Neutral';
        const agenda = stripResolvedNameTokensInText(f.agenda || 'Pursues regional interests').trim() || 'Pursues regional interests';
        const cleanNotes = f.notes ? stripResolvedNameTokensInText(f.notes).trim() : '';
        const notes = cleanNotes ? ` ${cleanNotes}.` : '';
        const text = `A ${standing.toLowerCase()} faction that ${agenda}.${notes}`;

        entries.push({
            comment: `FACTION: ${cleanName}`,
            content: `[Day 0 Baseline]\n${text}`,
            key: [],
            keysecondary: [],
            constant: false,
            selective: false,
            selectiveLogic: 0,
            addMemo: true,
            order: 100,
            position: 0,
            disable: true,
            probability: 100,
            useProbability: false,
            depth: 4,
            group: '',
            groupOverride: false,
            groupWeight: 100,
            extensions: { rpgCategory: 'FAC', rpgSkeleton: true },
        });
    }

    // Locations -> LOC
    const seenLocs = new Set();
    const mapList = Array.isArray(dossier.maps) ? dossier.maps : [];
    const axioms = Array.isArray(dossier.worldRules?.axioms) ? dossier.worldRules.axioms : [];
    const archNotes = axioms
        .map(a => a.architecturalNotes ? stripResolvedNameTokensInText(a.architecturalNotes).trim() : '')
        .filter(Boolean);
    const archSuffix = archNotes.length > 0 ? ` (Architecture: ${archNotes.join('; ')})` : '';

    for (const m of mapList) {
        const site = stripResolvedNameTokensInText(m.site || m.name || '').trim();
        if (!site || seenLocs.has(site.toLowerCase())) continue;
        seenLocs.add(site.toLowerCase());
        let desc = stripResolvedNameTokensInText(m.briefDescription || m.prompt || 'A notable regional territory.').trim();
        if (archSuffix) desc += archSuffix;

        entries.push({
            comment: `LOCATION: ${site}`,
            content: `[Day 0 Baseline]\n${desc}`,
            key: [],
            keysecondary: [],
            constant: false,
            selective: false,
            selectiveLogic: 0,
            addMemo: true,
            order: 100,
            position: 0,
            disable: true,
            probability: 100,
            useProbability: false,
            depth: 4,
            group: '',
            groupOverride: false,
            groupWeight: 100,
            extensions: { rpgCategory: 'LOC', rpgSkeleton: true },
        });
    }
    if (dossier.theKick?.startingLocation) {
        const startLoc = stripResolvedNameTokensInText(dossier.theKick.startingLocation).trim();
        if (startLoc && !seenLocs.has(startLoc.toLowerCase())) {
            seenLocs.add(startLoc.toLowerCase());
            let startDesc = 'The primary staging grounds for the impending journey.';
            if (archSuffix) startDesc += archSuffix;
            entries.push({
                comment: `LOCATION: ${startLoc}`,
                content: `[Day 0 Baseline]\n${startDesc}`,
                key: [],
                keysecondary: [],
                constant: false,
                selective: false,
                selectiveLogic: 0,
                addMemo: true,
                order: 100,
                position: 0,
                disable: true,
                probability: 100,
                useProbability: false,
                depth: 4,
                group: '',
                groupOverride: false,
                groupWeight: 100,
                extensions: { rpgCategory: 'LOC', rpgSkeleton: true },
            });
        }
    }

    // Conflicts -> EVENT
    if (dossier.theKick?.crisis) {
        const title = stripResolvedNameTokensInText(dossier.meta?.title || 'Campaign').trim() || 'Campaign';
        entries.push({
            comment: `CONFLICT: ${title} Crisis`,
            content: `[Day 0 Baseline]\n${stripResolvedNameTokensInText(dossier.theKick.crisis).trim()}`,
            key: [],
            keysecondary: [],
            constant: false,
            selective: false,
            selectiveLogic: 0,
            addMemo: true,
            order: 100,
            position: 0,
            disable: true,
            probability: 100,
            useProbability: false,
            depth: 4,
            group: '',
            groupOverride: false,
            groupWeight: 100,
            extensions: { rpgCategory: 'EVENT', rpgSkeleton: true },
        });
    }

    const monsters = dossier.monsters || [];
    for (const m of monsters) {
        const mName = stripResolvedNameTokensInText(m.name || '').trim();
        if (!mName) continue;
        const cleanWeakness = m.weakness ? stripResolvedNameTokensInText(m.weakness).trim() : '';
        const weakness = cleanWeakness ? ` Vulnerable to ${cleanWeakness}.` : '';
        const doom = Array.isArray(m.impendingDoom) && m.impendingDoom.length
            ? ` Looming progression: ${m.impendingDoom.map(d => stripResolvedNameTokensInText(String(d)).trim()).filter(Boolean).join(' → ')}.`
            : (typeof m.impendingDoom === 'string' && m.impendingDoom.trim()
                ? ` Looming progression: ${stripResolvedNameTokensInText(m.impendingDoom).trim()}.`
                : '');
        const desc = `Active threat posed by ${mName}.${weakness}${doom}`.trim();

        entries.push({
            comment: `CONFLICT: Threat of ${mName}`,
            content: `[Day 0 Baseline]\n${desc}`,
            key: [],
            keysecondary: [],
            constant: false,
            selective: false,
            selectiveLogic: 0,
            addMemo: true,
            order: 100,
            position: 0,
            disable: true,
            probability: 100,
            useProbability: false,
            depth: 4,
            group: '',
            groupOverride: false,
            groupWeight: 100,
            extensions: { rpgCategory: 'EVENT', rpgSkeleton: true },
        });
    }

    return entries;
}
