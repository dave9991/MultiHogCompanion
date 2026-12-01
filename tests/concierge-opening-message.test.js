import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildConciergeOpeningMessage } from '../concierge-runner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

describe('Concierge Opening Message & Starter Toggle', () => {
    it('wraps dossier.theKick.openingPrompt in upstream Begin the adventure + Initial Setup format', () => {
        const msg = buildConciergeOpeningMessage({
            meta: { title: 'Dust Tithe', premise: 'Fallback premise.' },
            theKick: {
                openingPrompt: 'Open in media res at the clerk barracks as Thorne holds the warrant high.',
            },
        });

        assert.strictEqual(
            msg,
            'Begin the adventure.\n\nInitial Setup:\nOpen in media res at the clerk barracks as Thorne holds the warrant high.',
        );
        assert.match(msg, /^\s*Begin the adventure\b/i);
    });

    it('falls back to dossier.meta.premise when openingPrompt is blank', () => {
        const msg = buildConciergeOpeningMessage({
            meta: { title: 'Dust Tithe', premise: 'A sandstorm cuts off the Gila County annex.' },
            theKick: { openingPrompt: '   ' },
        });

        assert.strictEqual(
            msg,
            'Begin the adventure.\n\nInitial Setup:\nA sandstorm cuts off the Gila County annex.',
        );
        assert.match(msg, /^\s*Begin the adventure\b/i);
    });

    it('returns bare Begin the adventure. when both openingPrompt and premise are empty', () => {
        const msg = buildConciergeOpeningMessage({
            meta: { title: 'Empty', premise: '' },
            theKick: { openingPrompt: '' },
        });

        assert.strictEqual(msg, 'Begin the adventure.');
        assert.match(msg, /^\s*Begin the adventure\b/i);
    });

    it('includes the checked Send Starter Message toggle in concierge-modal.html and wires it through concierge-ui.js and concierge-runner.js', () => {
        const modalHtml = fs.readFileSync(path.join(rootDir, 'concierge-modal.html'), 'utf8');
        const uiSrc = fs.readFileSync(path.join(rootDir, 'concierge-ui.js'), 'utf8');
        const runnerSrc = fs.readFileSync(path.join(rootDir, 'concierge-runner.js'), 'utf8');

        assert.match(modalHtml, /<input\s+type="checkbox"\s+id="mhc_send_starter_msg_checkbox"\s+checked\b/);
        assert.ok(uiSrc.includes('#mhc_send_starter_msg_checkbox'));
        assert.match(uiSrc, /launchPbtaCampaign\(activeDossier,\s*progressCb,\s*\{\s*wipeOldTitle,\s*sendStarterMessage\s*\}\)/);
        assert.match(runnerSrc, /const sendStarterMessage = options\?\.sendStarterMessage !== false;/);
        assert.match(runnerSrc, /if \(sendStarterMessage\) \{[\s\S]*?await sendOutgoingChatMessage\(openingText\);/);
    });

    it('frames Stage 3 opening_prompt examples as scene setup directives rather than second-person GM questions', () => {
        const promptSrc = fs.readFileSync(path.join(rootDir, 'concierge-prompt.js'), 'utf8');
        const dndPromptSrc = fs.readFileSync(path.join(rootDir, 'concierge-system-dnd5e.js'), 'utf8');

        const promptKickExamples = promptSrc.match(/opening_prompt:[^\n]+/g) || [];
        const dndKickExamples = dndPromptSrc.match(/opening_prompt:[^\n]+/g) || [];

        assert.ok(promptKickExamples.length >= 5, 'Expected opening_prompt lines in concierge-prompt.js');
        assert.ok(dndKickExamples.length >= 1, 'Expected opening_prompt line in concierge-system-dnd5e.js');

        for (const line of [...promptKickExamples, ...dndKickExamples]) {
            assert.doesNotMatch(
                line,
                /what do you do\?\s*$/i,
                `opening_prompt example should not end as a second-person GM question: ${line}`,
            );
        }
    });
});
