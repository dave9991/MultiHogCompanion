import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    sanitizeCampaignPrefix,
    bookBelongsToPrefixLocal,
    resolveChatCampaignScope,
    isForeignCampaignRouterKey,
    pruneForeignRouterKeys,
    reconcileRouterKeyIsolation,
    syncPinnedRouterKeysForActiveChat,
} from '../router-key-isolation.js';

describe('WRK-11: router-key-isolation', () => {
    it('prunes foreign _Rules, _Locations, _NPCs, and _World keys owned by another chat', () => {
        const rpgSettings = {
            activeRouterKeys: [
                'Dust_Decrees_Rules::0',
                'Echoes_Below_Rules::0',
                'Echoes_Below_NPCs::2',
            ],
            activeWorldKeys: ['Dust_Decrees_World::0', 'Echoes_Below_World::1'],
            keywordActivatedKeys: ['Dust_Decrees_Rules::0', 'Echoes_Below_Rules::0'],
            pinnedRouterKeys: ['Dust_Decrees_Rules::0', 'Echoes_Below_Rules::0'],
            chatStates: {
                'Dust & Decrees': {
                    campaignBooks: ['Dust_Decrees_Rules', 'Dust_Decrees_NPCs', 'Dust_Decrees_World'],
                    activeRouterKeys: ['Dust_Decrees_Rules::0', 'Echoes_Below_Rules::0'],
                    activeWorldKeys: ['Dust_Decrees_World::0', 'Echoes_Below_World::1'],
                    keywordActivatedKeys: ['Dust_Decrees_Rules::0', 'Echoes_Below_Rules::0'],
                    pinnedRouterKeys: ['Dust_Decrees_Rules::0', 'Echoes_Below_Rules::0'],
                },
                'Echoes Below': {
                    campaignBooks: ['Echoes_Below_Rules', 'Echoes_Below_NPCs', 'Echoes_Below_World'],
                },
            },
        };

        const res = pruneForeignRouterKeys(rpgSettings, 'Dust & Decrees');
        assert.equal(res.changed, true);
        assert.deepEqual(rpgSettings.activeRouterKeys, ['Dust_Decrees_Rules::0']);
        assert.deepEqual(rpgSettings.activeWorldKeys, ['Dust_Decrees_World::0']);
        assert.deepEqual(rpgSettings.keywordActivatedKeys, ['Dust_Decrees_Rules::0']);
        assert.deepEqual(rpgSettings.pinnedRouterKeys, ['Dust_Decrees_Rules::0']);

        const part = rpgSettings.chatStates['Dust & Decrees'];
        assert.deepEqual(part.activeRouterKeys, ['Dust_Decrees_Rules::0']);
        assert.deepEqual(part.activeWorldKeys, ['Dust_Decrees_World::0']);
        assert.deepEqual(part.keywordActivatedKeys, ['Dust_Decrees_Rules::0']);
        assert.deepEqual(part.pinnedRouterKeys, ['Dust_Decrees_Rules::0']);
    });

    it('prunes orphaned/deleted-chat campaign-suffixed keys not present in chatStates', () => {
        const rpgSettings = {
            activeRouterKeys: [
                'Aerielle_Ravencrest_PbtA_Fantasy_Dungeon_World_Fellowship_Locations::0',
                'Aerielle_Ravencrest_PbtA_Fantasy_Dungeon_World_Fellowship_Rules::1',
                'Test_PbtA_Dungeon_World_Locations::0',
                'Test_PbtA_Dungeon_World_Events::0',
            ],
            chatStates: {
                'Test PbtA Dungeon World': {
                    campaignBooks: ['Test_PbtA_Dungeon_World_Locations', 'Test_PbtA_Dungeon_World_Events'],
                    activeRouterKeys: [
                        'Aerielle_Ravencrest_PbtA_Fantasy_Dungeon_World_Fellowship_Locations::0',
                        'Test_PbtA_Dungeon_World_Locations::0',
                    ],
                },
            },
        };

        const res = pruneForeignRouterKeys(rpgSettings, 'Test PbtA Dungeon World');
        assert.equal(res.changed, true);
        assert.deepEqual(rpgSettings.activeRouterKeys, [
            'Test_PbtA_Dungeon_World_Locations::0',
            'Test_PbtA_Dungeon_World_Events::0',
        ]);
        assert.deepEqual(rpgSettings.chatStates['Test PbtA Dungeon World'].activeRouterKeys, [
            'Test_PbtA_Dungeon_World_Locations::0',
        ]);
    });

    it('preserves active campaign keys via renamedCampaignPrefix, routerCampaignPrefix, or sanitized chatId', () => {
        const rpgSettings = {
            activeRouterKeys: [
                'Custom_Prefix_Rules::0',
                'Another_Prefix_Quests::1',
                'My_Chat_Title_NPCs::2',
            ],
            chatStates: {
                'My Chat Title.jsonl': {
                    renamedCampaignPrefix: 'Custom_Prefix',
                    routerCampaignPrefix: 'Another_Prefix',
                },
            },
        };

        const scope1 = resolveChatCampaignScope(rpgSettings, 'My Chat Title');
        assert.equal(scope1.prefix, 'Custom_Prefix');
        assert.equal(isForeignCampaignRouterKey('Custom_Prefix_Rules::0', scope1), false);
        assert.equal(isForeignCampaignRouterKey('Other_Chat_Rules::0', scope1), true);

        const scope2 = resolveChatCampaignScope(
            { chatStates: { 'Plain Adventure': {} } },
            'Plain Adventure'
        );
        assert.equal(scope2.prefix, 'Plain_Adventure');
        assert.equal(isForeignCampaignRouterKey('Plain_Adventure_Rules::0', scope2), false);
        assert.equal(sanitizeCampaignPrefix('Plain Adventure.jsonl'), 'Plain_Adventure');
        assert.equal(bookBelongsToPrefixLocal('Plain_Adventure_Rules', 'Plain_Adventure'), true);
        assert.equal(bookBelongsToPrefixLocal('Plain_Adventure_Sub_Rules', 'Plain_Adventure'), false);
    });

    it('preserves standalone and shared user lorebooks not owned by another chat', () => {
        const rpgSettings = {
            activeRouterKeys: [
                'Dust_Decrees_Rules::0',
                'Eldoria::3',
                "Supergirl's Lorebook::1",
                'Echoes_Below_Rules::0',
            ],
            chatStates: {
                'Dust & Decrees': {
                    campaignBooks: ['Dust_Decrees_Rules'],
                },
                'Echoes Below': {
                    campaignBooks: ['Echoes_Below_Rules'],
                },
            },
        };

        pruneForeignRouterKeys(rpgSettings, 'Dust & Decrees');
        assert.deepEqual(rpgSettings.activeRouterKeys, [
            'Dust_Decrees_Rules::0',
            'Eldoria::3',
            "Supergirl's Lorebook::1",
        ]);
    });

    it('round-trips per-chat pinnedRouterKeys across Chat A -> Chat B -> Chat A', async () => {
        let saveCount = 0;
        const saveSettings = async () => { saveCount += 1; };

        const rpgSettings = {
            activeRouterKeys: ['Alpha_Rules::0'],
            pinnedRouterKeys: ['Alpha_Rules::0'],
            chatStates: {
                Alpha: {
                    campaignBooks: ['Alpha_Rules'],
                    activeRouterKeys: ['Alpha_Rules::0'],
                    pinnedRouterKeys: ['Alpha_Rules::0'],
                },
                Beta: {
                    campaignBooks: ['Beta_Rules'],
                    activeRouterKeys: ['Beta_Rules::1'],
                    pinnedRouterKeys: ['Beta_Rules::1'],
                },
            },
        };

        // Switch Alpha -> Beta
        await reconcileRouterKeyIsolation(rpgSettings, 'Beta', {
            previousChatId: 'Alpha',
            saveSettings,
        });
        assert.deepEqual(rpgSettings.pinnedRouterKeys, ['Beta_Rules::1']);
        assert.deepEqual(rpgSettings.chatStates.Alpha.pinnedRouterKeys, ['Alpha_Rules::0']);
        assert.ok(saveCount >= 1);

        // User pins another rule in Beta and syncs
        rpgSettings.pinnedRouterKeys.push('Beta_Rules::2');
        const synced = syncPinnedRouterKeysForActiveChat(rpgSettings, 'Beta');
        assert.equal(synced, true);
        assert.deepEqual(rpgSettings.chatStates.Beta.pinnedRouterKeys, ['Beta_Rules::1', 'Beta_Rules::2']);

        // Switch Beta -> Alpha: Beta pins saved, Alpha pins restored
        await reconcileRouterKeyIsolation(rpgSettings, 'Alpha', {
            previousChatId: 'Beta',
            saveSettings,
        });
        assert.deepEqual(rpgSettings.pinnedRouterKeys, ['Alpha_Rules::0']);
        assert.deepEqual(rpgSettings.chatStates.Beta.pinnedRouterKeys, ['Beta_Rules::1', 'Beta_Rules::2']);
    });

    it('migrates valid live pins on first visit when chatStates[A].pinnedRouterKeys is undefined', async () => {
        const rpgSettings = {
            activeRouterKeys: ['Alpha_Rules::0'],
            pinnedRouterKeys: ['Alpha_Rules::0', 'Echoes_Below_Rules::0'],
            chatStates: {
                Alpha: {
                    campaignBooks: ['Alpha_Rules'],
                },
                'Echoes Below': {
                    campaignBooks: ['Echoes_Below_Rules'],
                },
            },
        };

        const res = await reconcileRouterKeyIsolation(rpgSettings, 'Alpha');
        assert.equal(res.changed, true);
        assert.deepEqual(rpgSettings.pinnedRouterKeys, ['Alpha_Rules::0']);
        assert.deepEqual(rpgSettings.chatStates.Alpha.pinnedRouterKeys, ['Alpha_Rules::0']);
    });

    it('cleans foreign router keys and relationship maps on Concierge launch (includeRelationships: true)', () => {
        const rpgSettings = {
            activeRouterKeys: ['Old_Adventure_NPCs::0', 'New_Campaign_NPCs::0'],
            pinnedRouterKeys: ['Old_Adventure_Rules::0'],
            npcRelationshipValues: {
                'Old_Adventure_NPCs::0': { friendship: 2, affection: 1 },
                'New_Campaign_NPCs::0': { friendship: 1, affection: 0 },
            },
            npcRelationshipLog: {
                'Old_Adventure_NPCs::0': [{ delta: 2 }],
                'New_Campaign_NPCs::0': [{ delta: 1 }],
            },
            chatStates: {
                'Old Adventure': {
                    campaignBooks: ['Old_Adventure_NPCs', 'Old_Adventure_Rules'],
                },
                'New Campaign': {
                    campaignBooks: ['New_Campaign_NPCs', 'New_Campaign_Rules'],
                },
            },
        };

        const res = pruneForeignRouterKeys(rpgSettings, 'New Campaign', {
            campaignPrefix: 'New_Campaign',
            includeRelationships: true,
        });
        assert.equal(res.changed, true);
        assert.deepEqual(rpgSettings.activeRouterKeys, ['New_Campaign_NPCs::0']);
        assert.deepEqual(rpgSettings.pinnedRouterKeys, []);
        assert.deepEqual(Object.keys(rpgSettings.npcRelationshipValues), ['New_Campaign_NPCs::0']);
        assert.deepEqual(Object.keys(rpgSettings.npcRelationshipLog), ['New_Campaign_NPCs::0']);
    });
});
