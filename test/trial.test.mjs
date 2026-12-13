import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../backend/server.mjs';
import { createTrialStore } from '../backend/trial-store.mjs';

const modelConfig = { baseUrl: 'https://personal.example/v1', model: 'personal-model' };
const response = value => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] }));

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'what-if-story-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'state.json');
  const store = createTrialStore(path);
  const credentials = [];
  let calls = 0;
  let failNext = false;
  const server = createServer({ trialStore: store, fetchImpl: async (_url, options) => {
    calls++;
    credentials.push(options.headers.Authorization);
    if (failNext) { failNext = false; return new Response('', { status: 503 }); }
    const input = JSON.parse(JSON.parse(options.body).messages[1].content);
    return response(input.scenario
      ? { premise: input.scenario, facts: ['已经分手'], timeline: [], motives: [], unknowns: [] }
      : { branches: [{ title: '平静沟通', story: '双方说清了当时的误会。', terminal: true, children: [] }] });
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  async function post(route, body, token, key = 'personal-key') {
    const result = await fetch(url + route, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { 'X-User-Api-Key': key } : {}) },
      body: JSON.stringify(['/prepare', '/generate', '/trial/stories'].includes(route)
        ? { ...body, modelConfig } : body),
    });
    return { status: result.status, body: await result.json() };
  }
  return { url, path, post, credentials, get calls() { return calls; }, fail() { failNext = true; } };
}

test('personal API is required; story state survives restart without storing prose or keys', async t => {
  const app = await setup(t);
  const guest = (await app.post('/trial/guest', {})).body;
  assert.equal((await app.post('/trial/guest', { token: guest.token })).body.token, guest.token);
  assert.equal((await app.post('/trial/stories', {
    scenario: '如果分手后我道歉', context: '我们因为误会分手。', mode: 'light',
  }, guest.token, '')).status, 400);
  const story = (await app.post('/trial/stories', {
    scenario: '如果分手后我道歉', context: '我们因为误会分手，私密背景。', mode: 'light',
  }, guest.token)).body.story;
  assert.ok(story.id);
  assert.equal(story.funding, undefined);
  assert.equal((await app.post('/prepare', { storyId: story.id }, guest.token, '')).status, 400);
  assert.equal(app.calls, 0);
  assert.equal((await app.post('/prepare', { storyId: story.id, scenario: story.scenario,
    context: story.context }, guest.token)).status, 200);
  const frame = { premise: story.scenario, facts: ['已经分手'], timeline: [], motives: [], unknowns: [] };
  assert.equal((await app.post('/generate', { storyId: story.id, branchId: story.root.id,
    frame, branchState: '', legacyPath: [], levels: 3 }, guest.token, '')).status, 400);
  const generated = await app.post('/generate', { storyId: story.id, branchId: story.root.id,
    frame, branchState: '', legacyPath: [], levels: 3 }, guest.token);
  assert.equal(generated.status, 200);
  assert.ok(generated.body.branches[0].id);
  assert.equal((await app.post('/generate', { storyId: story.id, branchId: story.root.id, frame,
    branchState: '', legacyPath: [], levels: 3 }, guest.token)).status, 409);
  assert.deepEqual(app.credentials, ['Bearer personal-key', 'Bearer personal-key']);
  const saved = await readFile(app.path, 'utf8');
  for (const text of ['私密背景', 'personal-key', 'personal.example', '如果分手后我道歉', '平静沟通']) {
    assert.equal(saved.includes(text), false, text);
  }
  const restarted = createTrialStore(app.path);
  assert.equal((await restarted.getStory(guest.token, story.id)).status, 'complete');
  const next = await restarted.createStory(guest.token, {
    scenario: '如果重新联系', context: '我们很久没有联系。', mode: 'light',
  });
  assert.ok(next.id);
  assert.equal((await restarted.status(guest.token)).currentStoryId, next.id);
  await assert.rejects(restarted.getStory(guest.token, story.id), { status: 404 });
});

test('bad personal model settings release the claim and never use a server key', async t => {
  const app = await setup(t);
  const token = (await app.post('/trial/guest', {})).body.token;
  const story = (await app.post('/trial/stories', {
    scenario: '如果及时解释', context: '我们因为误会停止联系。', mode: 'normal',
  }, token)).body.story;
  for (const config of [null, {}, { baseUrl: 'http://personal.example/v1', model: 'model' },
    { baseUrl: 'https://127.0.0.1/v1', model: 'model' }]) {
    const result = await fetch(`${app.url}/prepare`, { method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'X-User-Api-Key': 'personal-key' },
      body: JSON.stringify({ storyId: story.id, scenario: story.scenario, context: story.context, modelConfig: config }),
    });
    assert.equal(result.status, 400);
  }
  assert.equal(app.calls, 0);
  assert.equal((await app.post('/prepare', { storyId: story.id, scenario: story.scenario,
    context: story.context }, token)).status, 200);
});

test('failed generation can retry without saving a partial branch', async t => {
  const app = await setup(t);
  const token = (await app.post('/trial/guest', {})).body.token;
  const story = (await app.post('/trial/stories', {
    scenario: '如果我主动解释', context: '我们发生了一次争吵。', mode: 'normal',
  }, token)).body.story;
  const prepared = await app.post('/prepare', { storyId: story.id, scenario: story.scenario,
    context: story.context }, token);
  assert.equal(prepared.status, 200);
  const input = { storyId: story.id, branchId: story.root.id, frame: prepared.body.frame,
    branchState: '', legacyPath: [], levels: 3 };
  app.fail();
  assert.equal((await app.post('/generate', input, token)).status, 502);
  assert.deepEqual((await createTrialStore(app.path).getStory(token, story.id)).root.children, []);
  assert.equal((await app.post('/generate', input, token)).status, 200);
});

test('legacy state strips story prose and free quota metadata', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'what-if-legacy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'state.json');
  const token = 'a'.repeat(43);
  const id = createHash('sha256').update(token).digest('hex');
  await writeFile(path, JSON.stringify({
    guests: { [id]: { starts: { '2026-10-05': 2 }, completed: {}, activeStoryId: 'story' } },
    days: { '2026-10-05': { stories: 2, modelCalls: 1 } },
    stories: { story: { id: 'story', visitorId: id, scenario: '私密假设', context: '私密背景',
      mode: 'light', funding: 'site', status: 'running', targetDepth: 8,
      root: { id: 'root', title: '私密假设', story: '', children: [] } } },
  }));
  const store = createTrialStore(path);
  await store.scrubLegacy();
  const saved = await readFile(path, 'utf8');
  for (const value of ['私密假设', '私密背景', '"days"', '"starts"', '"completed"', '"funding"']) {
    assert.equal(saved.includes(value), false, value);
  }
  assert.equal((await store.status(token)).activeStoryId, 'story');

  const version2 = JSON.parse(saved);
  version2.guests[id].starts = { '2026-10-05': 2 };
  version2.guests[id].completed = {};
  version2.stories.story.funding = 'site';
  version2.stories.story.modelCalls = 3;
  version2.days = { '2026-10-05': { stories: 2, modelCalls: 3 } };
  await writeFile(path, JSON.stringify(version2));
  await store.scrubLegacy();
  const cleaned = await readFile(path, 'utf8');
  for (const value of ['"days"', '"starts"', '"completed"', '"funding"', '"modelCalls"']) {
    assert.equal(cleaned.includes(value), false, value);
  }
  assert.equal((await store.getStory(token, 'story')).root.id, 'root');
});
