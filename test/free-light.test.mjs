import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../backend/server.mjs';
import { createTrialStore } from '../backend/trial-store.mjs';

// Simulate a deployment with the legacy free model enabled.
Object.assign(process.env, { AI_BASE_URL: 'https://site.example/v1', AI_MODEL: 'site-model',
  AI_API_KEY: 'site-secret-test', SITE_FREE_ENABLED: 'true' });
const personal = { modelConfig: { baseUrl: 'https://personal.example/v1', model: 'personal-model' } };
const frame = { premise: '如果我们坐下来谈谈', facts: [], timeline: [], motives: [], unknowns: [] };

async function setup(t, withStore = true) {
  const store = createTrialStore();
  const calls = [];
  const server = createServer({ trialStore: withStore ? store : undefined, serveWeb: true,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), auth: options.headers.Authorization, body: JSON.parse(options.body) });
      const input = JSON.parse(calls.at(-1).body.messages[1].content);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(input.scenario ? frame
        : { branches: [{ title: '认真告别', story: '我们尊重彼此不同的计划，决定结束关系。', terminal: true, children: [] }] }) } }] }));
    } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  async function post(route, body, token, key) {
    const response = await fetch(base + route, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { 'X-User-Api-Key': key } : {}) } });
    return { status: response.status, body: await response.json() };
  }
  const token = withStore ? (await post('/trial/guest', {})).body.token : null;
  return { base, post, token, calls, store };
}

test('all modes use personal credentials even with legacy site settings', async t => {
  const app = await setup(t);
  assert.deepEqual(await (await fetch(app.base + '/config')).json(), { trial: true, freeLight: false });
  for (const mode of ['light', 'normal', 'deep']) {
    const input = { scenario: frame.premise, context: '我们因旅行中的分歧分开。', mode, ...personal };
    const created = await app.post('/trial/stories', input, app.token, 'own-secret');
    assert.equal(created.status, 201);
    const story = created.body.story;
    const prepared = await app.post('/prepare', { ...input, storyId: story.id }, app.token, 'own-secret');
    assert.equal(prepared.status, 200);
    const generated = await app.post('/generate', {
      storyId: story.id, branchId: story.root.id, levels: mode === 'deep' ? 2 : 3, frame, ...personal,
    }, app.token, 'own-secret');
    assert.equal(generated.status, 200);
    assert.doesNotMatch(JSON.stringify([created, prepared, generated]), /own-secret|site-secret-test/);
  }
  assert.equal(app.calls.length, 6);
  for (const call of app.calls) {
    assert.equal(call.url, 'https://personal.example/v1/chat/completions');
    assert.equal(call.auth, 'Bearer own-secret');
    assert.equal(call.body.model, 'personal-model');
  }
  for (const path of ['/.env.local', '/.env', '/backend/server.mjs']) {
    assert.equal((await fetch(app.base + path)).status, 404);
  }
});

test('missing keys are rejected on create, prepare and generate even with forged mode or funding', async t => {
  const app = await setup(t);
  for (const mode of ['light', 'normal', 'deep']) {
    assert.equal((await app.post('/trial/stories', { scenario: frame.premise, context: '我们分手了。', mode }, app.token)).status, 400);
    assert.equal((await app.post('/trial/stories', {
      scenario: frame.premise, context: '背景', mode, funding: 'site', ...personal,
    }, app.token)).status, 400);
    const { body: { story } } = await app.post('/trial/stories', { scenario: frame.premise, context: '我们分手了。', mode, ...personal }, app.token, 'own-secret');
    for (const route of ['/prepare', '/generate']) {
      assert.equal((await app.post(route, { storyId: story.id, mode: 'light', branchId: story.root.id, levels: 3, frame }, app.token)).status, 400);
    }
    assert.equal(app.calls.length, 0);
    await app.post(`/trial/stories/${story.id}/abandon`, {}, app.token);
  }
  const light = (await app.post('/trial/stories', {
    scenario: frame.premise, context: '我们分手了。', mode: 'light', ...personal,
  }, app.token, 'own-secret')).body.story;
  const stranger = (await app.post('/trial/guest', {})).body.token;
  assert.equal((await app.post('/prepare', { storyId: light.id, mode: 'light', ...personal }, stranger, 'own-secret')).status, 404);
  assert.equal(app.calls.length, 0);
});

test('the published page sends its personal key only when preparing and generating', async t => {
  const app = await setup(t);
  const input = { mode: 'light', funding: 'own', context: '旅行归来', scenario: frame.premise };
  const created = await app.post('/trial/stories', input, app.token);
  assert.equal(created.status, 201);
  const { story } = created.body;
  assert.equal(story.funding, 'own');
  const prepare = { storyId: story.id, scenario: story.scenario, context: story.context };
  assert.equal((await app.post('/prepare', prepare, app.token)).status, 400);
  assert.equal(app.calls.length, 0);
  assert.equal((await app.post('/prepare', { ...prepare, ...personal }, app.token, 'own-secret')).status, 200);
  const generate = { storyId: story.id, branchId: story.root.id, levels: 3, frame };
  assert.equal((await app.post('/generate', generate, app.token)).status, 400);
  assert.equal((await app.post('/generate', { ...generate, ...personal }, app.token, 'own-secret')).status, 200);
  assert.deepEqual(app.calls.map(call => call.auth), ['Bearer own-secret', 'Bearer own-secret']);
});

test('personal endpoints never receive site key and malformed personal config cannot fall back', async t => {
  const app = await setup(t);
  const story = (await app.post('/trial/stories', { scenario: frame.premise, context: '我们分手了。', mode: 'normal', ...personal }, app.token, 'own-secret')).body.story;
  assert.equal((await app.post('/prepare', { storyId: story.id, scenario: story.scenario, context: story.context, ...personal }, app.token, 'own-secret')).status, 200);
  assert.equal(app.calls[0].url, 'https://personal.example/v1/chat/completions');
  assert.equal(app.calls[0].auth, 'Bearer own-secret');
  await app.post(`/trial/stories/${story.id}/abandon`, {}, app.token);
  for (const modelConfig of [{ baseUrl: 'https://attacker.example/v1', model: 'arbitrary' }, { baseUrl: 'http://127.0.0.1', model: 'x' }]) {
    assert.equal((await app.post('/trial/stories', { scenario: frame.premise, context: '背景', mode: 'light', modelConfig }, app.token)).status, 400);
  }
  assert.equal(app.calls.length, 1);
});

test('stateless requests cannot borrow site credentials', async t => {
  const app = await setup(t, false);
  assert.equal((await (await fetch(app.base + '/config')).json()).freeLight, false);
  assert.equal((await app.post('/prepare', { scenario: frame.premise, mode: 'light' })).status, 400);
  assert.equal(app.calls.length, 0);
});
