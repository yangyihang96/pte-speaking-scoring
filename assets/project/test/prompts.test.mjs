// 说明的指纹。改了说明这里会失败，这是故意的：提醒你同时换版本号，不然旧成绩和新成绩混在一起分不清。
// 确认要改的话：更新 src/scoring/versions.js 里对应的版本号，再把下面的指纹换成报错里给出的新值。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as prompts from '../src/scoring/prompts.js';
import { POLICY } from '../src/scoring/versions.js';

const fingerprint = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

test('发给模型的说明没有在不换版本号的情况下变动', () => {
  assert.deepEqual({
    [POLICY.describeImage]: fingerprint(prompts.describeImageInstructions({ facts: true })),
    [POLICY.oral]: fingerprint(prompts.oralInstructions({ notes: false })),
    [POLICY.notesEstimate]: fingerprint(prompts.oralInstructions({ notes: true })),
    [POLICY.reading]: fingerprint(prompts.READING_RULES),
    [POLICY.listen]: fingerprint(prompts.LISTEN_RULES),
    [POLICY.direct]: fingerprint(prompts.directInstructions({ type: 'di', facts: true }) + prompts.directInstructions({ type: 'rl' }) + prompts.directInstructions({ type: 'sgd', notes: true })),
  }, FINGERPRINTS);
});

const FINGERPRINTS = {
  'di-content-evidence-v15': 'd3e2e05afa097d43',
  'oral-content-evidence-v6': '2686e350ef72715b',
  'sgd-notes-estimate-v2': 'dbe3dfa1c3d53317',
  'oral-reading-claude-v1': '0565bd1400f7c9b0',
  'astra-listen-1': 'b6be35f582f68348',
  'astra-direct-2': '08694f0dc827046c',
};
