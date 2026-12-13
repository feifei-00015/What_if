import test from 'node:test';
import assert from 'node:assert/strict';
import { subtreeProgress } from '../web/generation-flow.mjs';
import { EXAMPLE_NODES, EXAMPLE_TOTAL, createExampleStory, revealExampleBatch } from '../web/example-story.mjs';

test('preset reveals exactly 50 connected nodes in complete subtree batches, with supported final outcomes', () => {
  const source = createExampleStory();
  assert.equal(source.mode, 'normal');
  assert.equal(EXAMPLE_TOTAL, 50);
  assert.equal(source.root.children.length, 0);
  const batches = [];
  let batch;
  while ((batch = revealExampleBatch(source))) batches.push(batch);
  assert.equal(source.revealed, 49);
  assert.deepEqual(batches.map(batch => batch.stage), [1, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3]);
  assert.ok(batches[0].count > 1);
  assert.equal(revealExampleBatch(source), false);
  const ids = new Set();
  let leaves = 0;
  function visit(node, depth = 0) {
    assert.ok(!ids.has(node.id)); ids.add(node.id);
    assert.ok(depth <= source.targetDepth);
    assert.ok(node.title && node.story);
    assert.equal(node.terminal, node.children.length === 0);
    assert.ok(node.children.length <= 3);
    if (node.terminal) leaves++;
    node.children.forEach(child => visit(child, depth + 1));
  }
  visit(source.root);
  assert.equal(ids.size, 50);
  assert.ok(leaves >= 15);
  assert.ok(EXAMPLE_NODES.some(row => row[3].includes('分手')));
  assert.ok(EXAMPLE_NODES.some(row => row[3].includes('继续关系')));
  assert.equal(createExampleStory().revealed, 0);
  assert.equal(createExampleStory().root.children.length, 0);
});


test('first batch exposes all initial directions, and every second-stage frontier finishes before stage three', () => {
  const source = createExampleStory();
  const first = revealExampleBatch(source);
  assert.equal(first.stage, 1);
  assert.equal(source.root.children[0].id, 'talk');
  assert.deepEqual(source.root.children[0].children.map(node => node.id), ['a', 'b', 'c']);
  assert.equal(subtreeProgress(source.root).deepest, 3);
  assert.deepEqual(subtreeProgress(source.root).pending.map(item => item.node.id), ['a1', 'b1', 'c1']);
  assert.deepEqual(revealExampleBatch(source), { stage: 2, count: 8, branchId: 'a1' });
  const halfway = structuredClone(source);
  assert.equal(subtreeProgress(halfway.root).pending[0].node.id, 'b1');
  assert.equal(revealExampleBatch(halfway).stage, 2);
  assert.equal(revealExampleBatch(halfway).stage, 2);
  assert.equal(subtreeProgress(halfway.root).deepest, 6);
  assert.ok(subtreeProgress(halfway.root).pending.every(item => item.stage === 3));
  const secondStageNodes = halfway.revealed;
  assert.equal(secondStageNodes, 36);
  assert.equal(revealExampleBatch(halfway).stage, 3);
  while (revealExampleBatch(halfway)) {}
  assert.equal(halfway.revealed, 49);
  assert.equal(subtreeProgress(halfway.root).pending.length, 0);
});
