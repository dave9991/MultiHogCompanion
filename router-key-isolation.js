/**
 * router-key-isolation.js — MultiHog Companion (WRK-11)
 *
 * Isolates MultiHog's router keys (`activeRouterKeys`, `activeWorldKeys`,
 * `keywordActivatedKeys`, `pinnedRouterKeys`) per adventure chat.
 *
 * Upstream MultiHog injects all `activeRouterKeys` under `## ACTIVE LORE (AGENT)`
 * without scoping by campaign prefix/ownership, and omits `pinnedRouterKeys` from
 * per-chat persistence (`chatStates[chatId]`), causing rules or lorebook entries
 * from other adventures to bleed into the active prompt.
 */

export const CAMPAIGN_BOOK_SUFFIX_RE =
    /^(.+)_(NPCs|Bestiary|Factions|Locations|Quests|Rules|Events|Items|Canon|Skeleton|World|Chronicle)$/i;

const ROUTER_KEY_ARRAY_FIELDS = [
    'activeRouterKeys',
    'activeWorldKeys',
    'keywordActivatedKeys',
    'pinnedRouterKeys',
];

/**
 * Strips trailing `.jsonl` and trims whitespace from a chat identifier.
 * @param {string | null | undefined} chatId
 * @returns {string}
 */
function normalizeChatId(chatId) {
    return String(chatId || '').replace(/\.jsonl$/i, '').trim();
}

/**
 * Looks up a chat's partition in `rpgSettings.chatStates` with or without `.jsonl`.
 * @param {Record<string, any> | null | undefined} rpgSettings
 * @param {string | null | undefined} chatId
 * @returns {Record<string, any> | null}
 */
function findChatPartition(rpgSettings, chatId) {
    const chatStates = rpgSettings?.chatStates;
    if (!chatStates || typeof chatStates !== 'object') return null;
    const cleanId = normalizeChatId(chatId);
    return (
        (cleanId && chatStates[cleanId]) ||
        (chatId && chatStates[chatId]) ||
        (cleanId && chatStates[`${cleanId}.jsonl`]) ||
        null
    );
}

/**
 * Mirrors upstream's `sanitizeCampaignPrefixString`:
 * strips `.jsonl`, replaces non-alphanumeric runs with `_`, and trims `_`.
 * @param {string | null | undefined} name
 * @returns {string}
 */
export function sanitizeCampaignPrefix(name) {
    if (!name) return '';
    return String(name)
        .replace(/\.jsonl$/i, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

/**
 * Mirrors upstream's `bookBelongsToPrefix`:
 * true if `bookName` equals `prefix` (case-insensitive) or is `prefix_<singleSegment>`.
 * @param {string | null | undefined} bookName
 * @param {string | null | undefined} prefix
 * @returns {boolean}
 */
export function bookBelongsToPrefixLocal(bookName, prefix) {
    if (!bookName || !prefix) return false;
    const lowerBook = String(bookName).toLowerCase();
    const lowerPref = String(prefix).toLowerCase();
    if (lowerBook === lowerPref) return true;
    if (!lowerBook.startsWith(lowerPref + '_')) return false;
    const rest = lowerBook.slice(lowerPref.length + 1);
    return rest.length > 0 && !rest.includes('_');
}

/**
 * Resolves the active chat's campaign ownership scope and other chats' scopes.
 * @param {Record<string, any> | null | undefined} rpgSettings
 * @param {string | null | undefined} chatId
 * @param {{ campaignPrefix?: string }} [options]
 * @returns {{
 *   chatId: string,
 *   prefix: string,
 *   ownedBooks: Set<string>,
 *   otherOwnedBooks: Set<string>,
 *   otherPrefixes: string[],
 * }}
 */
export function resolveChatCampaignScope(rpgSettings, chatId, { campaignPrefix } = {}) {
    const cleanChatId = normalizeChatId(chatId);
    const chatStates = rpgSettings?.chatStates || {};
    const part = findChatPartition(rpgSettings, chatId);

    const prefix = sanitizeCampaignPrefix(
        campaignPrefix ||
        part?.renamedCampaignPrefix ||
        part?.routerCampaignPrefix ||
        cleanChatId
    );

    const ownedBooks = new Set(
        (Array.isArray(part?.campaignBooks) ? part.campaignBooks : [])
            .map(b => String(b || '').trim().toLowerCase())
            .filter(Boolean)
    );

    const otherOwnedBooks = new Set();
    const otherPrefixes = [];
    const seenOtherPrefixes = new Set();

    for (const [otherId, otherState] of Object.entries(chatStates)) {
        if (normalizeChatId(otherId) === cleanChatId) continue;
        if (!otherState || typeof otherState !== 'object') continue;

        if (Array.isArray(otherState.campaignBooks)) {
            for (const book of otherState.campaignBooks) {
                const lower = String(book || '').trim().toLowerCase();
                if (lower && !ownedBooks.has(lower)) {
                    otherOwnedBooks.add(lower);
                }
            }
        }

        const otherPrefix = sanitizeCampaignPrefix(
            otherState.renamedCampaignPrefix ||
            otherState.routerCampaignPrefix ||
            otherId
        );
        const lowerOtherPrefix = otherPrefix.toLowerCase();
        if (
            otherPrefix &&
            lowerOtherPrefix !== prefix.toLowerCase() &&
            !seenOtherPrefixes.has(lowerOtherPrefix)
        ) {
            seenOtherPrefixes.add(lowerOtherPrefix);
            otherPrefixes.push(otherPrefix);
        }
    }

    return {
        chatId: cleanChatId,
        prefix,
        ownedBooks,
        otherOwnedBooks,
        otherPrefixes,
    };
}

/**
 * Returns true if `keyId` (`BookName::uid`) belongs to a foreign adventure
 * rather than the active chat or a standalone/shared user lorebook.
 * @param {string | null | undefined} keyId
 * @param {{
 *   chatId: string,
 *   prefix: string,
 *   ownedBooks: Set<string>,
 *   otherOwnedBooks: Set<string>,
 *   otherPrefixes: string[],
 * }} scope
 * @returns {boolean}
 */
export function isForeignCampaignRouterKey(keyId, scope) {
    if (typeof keyId !== 'string' || !keyId.includes('::')) return false;
    const bookName = keyId.split('::')[0].trim();
    if (!bookName) return false;
    const lowerBook = bookName.toLowerCase();

    // 1. Active adventure ownership: always keep.
    if (scope.ownedBooks.has(lowerBook)) return false;
    if (scope.prefix && bookBelongsToPrefixLocal(bookName, scope.prefix)) return false;

    // 2. Owned by another chat's partition or prefix: always prune.
    if (scope.otherOwnedBooks.has(lowerBook)) return true;
    for (const otherPref of scope.otherPrefixes) {
        if (bookBelongsToPrefixLocal(bookName, otherPref)) return true;
    }

    // 3. Orphaned/deleted-chat campaign-suffixed book: always prune.
    if (CAMPAIGN_BOOK_SUFFIX_RE.test(bookName)) return true;

    // 4. Standalone/shared user lorebook (e.g. "Eldoria"): preserve.
    return false;
}

/**
 * Filters foreign campaign keys out of router arrays (and optionally relationship maps)
 * on both live `rpgSettings` and `rpgSettings.chatStates[chatId]`.
 * @param {Record<string, any> | null | undefined} rpgSettings
 * @param {string | null | undefined} chatId
 * @param {{ campaignPrefix?: string, includeRelationships?: boolean }} [options]
 * @returns {{ changed: boolean, removed: Record<string, string[]> }}
 */
export function pruneForeignRouterKeys(
    rpgSettings,
    chatId,
    { campaignPrefix, includeRelationships = false } = {}
) {
    if (!rpgSettings || typeof rpgSettings !== 'object') {
        return { changed: false, removed: {} };
    }

    const scope = resolveChatCampaignScope(rpgSettings, chatId, { campaignPrefix });
    const part = findChatPartition(rpgSettings, chatId);

    /** @type {Record<string, string[]>} */
    const removed = {};
    let changed = false;

    for (const field of ROUTER_KEY_ARRAY_FIELDS) {
        if (Array.isArray(rpgSettings[field])) {
            const kept = [];
            for (const key of rpgSettings[field]) {
                if (isForeignCampaignRouterKey(key, scope)) {
                    removed[field] = removed[field] || [];
                    removed[field].push(key);
                    changed = true;
                } else {
                    kept.push(key);
                }
            }
            if (kept.length !== rpgSettings[field].length) {
                rpgSettings[field] = kept;
            }
        }

        if (part && Array.isArray(part[field])) {
            const partKept = [];
            for (const key of part[field]) {
                if (isForeignCampaignRouterKey(key, scope)) {
                    if (!removed[field]?.includes(key)) {
                        removed[field] = removed[field] || [];
                        removed[field].push(key);
                    }
                    changed = true;
                } else {
                    partKept.push(key);
                }
            }
            if (partKept.length !== part[field].length) {
                part[field] = partKept;
            }
        }
    }

    if (includeRelationships) {
        for (const relField of ['npcRelationshipValues', 'npcRelationshipLog']) {
            for (const target of [rpgSettings, part]) {
                const map = target?.[relField];
                if (!map || typeof map !== 'object') continue;
                for (const key of Object.keys(map)) {
                    if (isForeignCampaignRouterKey(key, scope)) {
                        delete map[key];
                        removed[relField] = removed[relField] || [];
                        if (!removed[relField].includes(key)) {
                            removed[relField].push(key);
                        }
                        changed = true;
                    }
                }
            }
        }
    }

    return { changed, removed };
}

/**
 * Reconciles per-chat `pinnedRouterKeys` and prunes foreign keys across all router
 * arrays on chat switch or initial load.
 * @param {Record<string, any> | null | undefined} rpgSettings
 * @param {string | null | undefined} targetChatId
 * @param {{
 *   previousChatId?: string | null,
 *   campaignPrefix?: string,
 *   saveSettings?: ((immediate?: boolean) => Promise<any>) | null,
 * }} [options]
 * @returns {Promise<{ changed: boolean, removed: Record<string, string[]> }>}
 */
export async function reconcileRouterKeyIsolation(
    rpgSettings,
    targetChatId,
    { previousChatId = null, campaignPrefix, saveSettings = null } = {}
) {
    if (!rpgSettings || typeof rpgSettings !== 'object' || !targetChatId) {
        return { changed: false, removed: {} };
    }

    const prevId = normalizeChatId(previousChatId);
    const nextId = normalizeChatId(targetChatId);
    if (!nextId) return { changed: false, removed: {} };

    // Step A: Save previous chat's live pinnedRouterKeys into its partition.
    const prevPart = prevId ? findChatPartition(rpgSettings, prevId) : null;
    if (prevId && prevId !== nextId && prevPart) {
        const prevScope = resolveChatCampaignScope(rpgSettings, prevId);
        const livePins = Array.isArray(rpgSettings.pinnedRouterKeys)
            ? rpgSettings.pinnedRouterKeys
            : [];
        prevPart.pinnedRouterKeys = livePins.filter(
            k => !isForeignCampaignRouterKey(k, prevScope)
        );
    }

    // Step B: Restore target chat's pinnedRouterKeys (or migrate valid live pins on first visit).
    const targetPart = findChatPartition(rpgSettings, targetChatId);
    const nextScope = resolveChatCampaignScope(rpgSettings, nextId, { campaignPrefix });
    const beforePinned = JSON.stringify(rpgSettings.pinnedRouterKeys || []);

    if (targetPart && Array.isArray(targetPart.pinnedRouterKeys)) {
        const restored = targetPart.pinnedRouterKeys.filter(
            k => !isForeignCampaignRouterKey(k, nextScope)
        );
        rpgSettings.pinnedRouterKeys = restored;
        targetPart.pinnedRouterKeys = [...restored];
    } else {
        const livePins = Array.isArray(rpgSettings.pinnedRouterKeys)
            ? rpgSettings.pinnedRouterKeys
            : [];
        const migrated = livePins.filter(
            k => !isForeignCampaignRouterKey(k, nextScope)
        );
        rpgSettings.pinnedRouterKeys = migrated;
        if (targetPart) {
            targetPart.pinnedRouterKeys = [...migrated];
        }
    }

    const pinnedChanged = JSON.stringify(rpgSettings.pinnedRouterKeys || []) !== beforePinned;

    // Step C: Prune foreign keys across all router arrays.
    const res = pruneForeignRouterKeys(rpgSettings, nextId, { campaignPrefix });
    const totalChanged = res.changed || pinnedChanged;

    // Step D: Log and persist when isolation modified state.
    if (totalChanged) {
        console.log(`[MultiHog Companion] WRK-11: Isolated router keys for "${nextId}"`, res.removed);
        if (typeof saveSettings === 'function') {
            await Promise.resolve(saveSettings(true)).catch(() => {});
        }
    }

    return { changed: totalChanged, removed: res.removed };
}

/**
 * Mirrors live `pinnedRouterKeys` (stripped of foreign keys) into `chatStates[activeChatId]`
 * when settings are updated (e.g. user Pin/Unpin click).
 * @param {Record<string, any> | null | undefined} rpgSettings
 * @param {string | null | undefined} activeChatId
 * @returns {boolean}
 */
export function syncPinnedRouterKeysForActiveChat(rpgSettings, activeChatId) {
    if (!rpgSettings || typeof rpgSettings !== 'object' || !activeChatId) return false;
    const cleanId = normalizeChatId(activeChatId);
    if (!cleanId) return false;

    const scope = resolveChatCampaignScope(rpgSettings, cleanId);
    const livePins = Array.isArray(rpgSettings.pinnedRouterKeys)
        ? rpgSettings.pinnedRouterKeys
        : [];
    const cleanedPins = livePins.filter(k => !isForeignCampaignRouterKey(k, scope));

    let updated = false;
    if (cleanedPins.length !== livePins.length) {
        rpgSettings.pinnedRouterKeys = cleanedPins;
        updated = true;
    }

    const part = findChatPartition(rpgSettings, activeChatId);
    if (part && JSON.stringify(part.pinnedRouterKeys || null) !== JSON.stringify(cleanedPins)) {
        part.pinnedRouterKeys = [...cleanedPins];
        updated = true;
    }

    return updated;
}
