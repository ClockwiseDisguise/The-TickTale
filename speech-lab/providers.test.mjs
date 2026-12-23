import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createProviders } from './providers.mjs';
import { ledger } from './store.mjs';

const profile = {
  name: '测试接口', url: 'https://llm.example.test/v1/chat/completions',
  model: 'test-chat', apiKey: 'fake-secret-do-not-leak', inputPrice: 100, outputPrice: 200,
};
const wire = {
  method: 'POST', headers: { Authorization: 'Bearer placeholder', Cookie: 'ignore' },
  body: JSON.stringify({ model: 'placeholder', messages: [{role: 'user', content: '你好'}], max_tokens: 256 }),
};
const content = '{"ok":true}';
const reply = {
  choices: [{message: {role: 'assistant', content, reasoning_content: 'private'}}],
  usage: {prompt_tokens: 200, completion_tokens: 51},
};

function setup(t, options = {}) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'ticktale-lab-'));
  t.after(() => dir.remove());
  const row = {spent: 0, reserved: 0, budget: 100, charges: []};
  const calls = [];
  const injected = {
    allowNetwork: true,
    lookup: async () => [{address: '8.8.8.8', family: 4}],
    request(opts, respond) {
      const req = new EventEmitter();
      req.destroy = () => { req.destroyed = true; };
      req.end = body => {
        calls.push({opts, body, reserved: row.reserved});
        const response = Readable.from([Buffer.from(JSON.stringify(reply))]);
        respond(Object.assign(response, {statusCode: 200}));
      };
      return req;
    },
    ...options,
  };
  const open = () => createProviders(dir.path, injected);
  return {dir: dir.path, open, api: open(), row, book: ledger(row, () => {}, () => !row.blocked), calls};
}

test('多套接口持久化后仍可使用，保存结果、列表、磁盘均无明文密钥，删除仅影响选中项', async t => {
  const {api, dir, open, book, calls} = setup(t);
  const saved = api.save(profile);
  const draft = api.save({name: '草稿', model: 'beta', url: profile.url});
  assert.equal(saved.hasKey, true);
  assert.equal(draft.hasKey, false);
  assert.equal(draft.inputPrice, null);
  assert.notEqual(saved.id, draft.id);
  assert.ok(!JSON.stringify([saved, open().list()]).includes(profile.apiKey));
  for (const file of readdirSync(dir)) assert.ok(!readFileSync(join(dir, file)).includes(profile.apiKey));
  open().save({...saved, apiKey: '', model: 'beta'});
  const gateway = open().gateway(saved.id, book);
  assert.equal(gateway.model, 'beta');
  await gateway.fetch('https://fixture.invalid', wire);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer ' + profile.apiKey);
  api.remove(saved.id);
  assert.deepEqual(open().list(), [draft]);
  assert.throws(() => api.gateway(saved.id, book), /接口/);
  await assert.rejects(gateway.fetch('', wire));
  assert.equal(calls.length, 1);
});

test('修改地址禁止沿用旧密钥，变更失败不覆盖原记录，加密文件损坏也不静默覆盖', async t => {
  const {api, dir, open, book, calls} = setup(t);
  const saved = api.save(profile);
  const moved = {...saved, url: 'https://other.example.test/v1/chat/completions'};
  assert.throws(() => api.save({...moved, apiKey: ''}), /密钥/);
  assert.deepEqual(open().list(), [saved]);
  api.save({...moved, apiKey: 'another-secret'});
  await api.gateway(saved.id, book).fetch('', wire);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer another-secret');
  writeFileSync(join(dir, 'providers.enc'), 'invalid');
  assert.throws(() => open().save(profile), /读取|解密/);
  assert.equal(readFileSync(join(dir, 'providers.enc'), 'utf8'), 'invalid');
});

test('默认离线，开启后仍须有密钥和两项正数单价，余额不足或已取消时不能发送', async t => {
  const {dir, api, book, calls, row} = setup(t);
  const saved = api.save(profile);
  assert.throws(() => createProviders(dir).gateway(saved.id, book), /未开启|未启用/);
  for (const patch of [{apiKey: ''}, {inputPrice: null}, {outputPrice: ''}]) {
    const draft = api.save({...profile, ...patch});
    assert.throws(() => api.gateway(draft.id, book), /密钥|单价/);
  }
  for (const inputPrice of [-1, Infinity, NaN]) assert.throws(() => api.save({...profile, inputPrice}), /单价/);
  const gate = api.gateway(saved.id, book);
  await assert.rejects(gate.fetch('', {...wire, signal: AbortSignal.abort()}), /取消/);
  row.budget = 1;
  await assert.rejects(gate.fetch('', wire), /余额|预算/);
  assert.equal(calls.length, 0);
  assert.equal(row.charges.length, 0);
});

test('拒绝不完整 HTTPS、URL 凭据和特殊用途地址，包括数字简写与嵌入内网地址的 IPv6', t => {
  const {api} = setup(t);
  for (const url of [
    'http://api.test/chat', 'https://api.test', 'https://secret@api.test/chat',
    'https://api.test/chat?key=xyz', 'https://api.test/chat#secret',
    ...['localhost.', 'meta.internal', '127.1', '0x7f000001', '10.42.0.8', '169.254.169.254',
      '100.100.100.200', '172.16.0.1', '192.168.0.1', '0.0.0.0', '224.0.0.1', '[::1]',
      '[fd00::5]', '[fe80::1]', '[::ffff:192.168.1.1]', '[64:ff9b::a00:1]',
      '[2002:a00:1::1]'].map(host => 'https://' + host + '/chat'),
  ]) assert.throws(() => api.save({...profile, url}), /地址|HTTPS/, url);
});

test('每次解析都检查全部记录，仅向已校验的地址直连，使用实际域名验证 TLS 和重写请求', async t => {
  let resolutions = 0;
  const {api, book, calls, row} = setup(t, {
    lookup: async (host, {all}) => {
      assert.equal(host, 'llm.example.test');
      assert.equal(all, true);
      const answer = [{address: '2606:4700:4700::1111', family: 6}];
      if (resolutions++) answer.push({address: '192.168.1.1', family: 4});
      return answer;
    },
  });
  const gateway = api.gateway(api.save(profile).id, book);
  const response = await gateway.fetch('https://attacker.invalid', wire);
  const {opts, body, reserved} = calls[0];
  assert.equal(opts.hostname, '2606:4700:4700::1111');
  assert.equal(opts.servername, 'llm.example.test');
  assert.equal(opts.headers.Host, 'llm.example.test');
  assert.equal(opts.path, '/v1/chat/completions');
  assert.equal(opts.agent, false);
  assert.equal(opts.rejectUnauthorized, true);
  assert.equal(opts.headers.Cookie, undefined);
  assert.equal(JSON.parse(body).model, profile.model);
  assert.ok(reserved >= 6);
  assert.equal(row.reserved, 0);
  assert.equal(row.spent, 4);
  const data = await response.json();
  assert.equal(data.choices[0].message.content, content);
  assert.equal(data.choices[0].message.reasoning_content, undefined);
  assert.deepEqual(data.usage, reply.usage);
  await assert.rejects(gateway.fetch('', wire), /地址|公网/);
  assert.equal(calls.length, 1);
  assert.equal(row.charges.length, 1);
});

test('支持 max_completion_tokens，测试连接与游戏共用计费入口', async t => {
  const {api, book, calls, row} = setup(t);
  const result = await api.test(api.save({...profile, model: 'gpt-5'}).id, book);
  assert.equal(result.ok, true);
  assert.ok(JSON.parse(calls[0].body).max_completion_tokens > 0);
  assert.equal(row.spent, 4);
  assert.ok(!JSON.stringify(result).includes(profile.apiKey));
});

test('代理映射仅用于固定的 OpenAI 聊天地址，其他域名、端口和路径仍受限', async t => {
  const {api, book, calls} = setup(t, {lookup: async () => [{address: '198.18.0.69', family: 4}]});
  const saved = api.save({...profile, model: 'gpt-6-luna', url: 'https://api.openai.com/v1/completions'});
  assert.equal(saved.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal((await api.test(saved.id, book)).ok, true);
  assert.equal(calls[0].opts.servername, 'api.openai.com');
  assert.equal(calls[0].opts.rejectUnauthorized, true);
  assert.equal(calls[0].opts.path, '/v1/chat/completions');
  assert.equal(JSON.parse(calls[0].body).max_completion_tokens, 16);
  for (const url of [profile.url, 'https://api.openai.com:8443/v1/chat/completions', 'https://api.openai.com/other']) {
    const blocked = api.save({...profile, url});
    assert.equal((await api.test(blocked.id, book)).ok, false);
  }
  assert.equal(calls.length, 1);
});

test('拒绝重定向，不回传上游错误与密钥，缺少有效用量时保留整笔预占', async t => {
  for (const [statusCode, payload] of [
    [307, reply], [401, {error: profile.apiKey}], [200, {choices: reply.choices}],
    [200, {choices: reply.choices, usage: {prompt_tokens: -1, completion_tokens: 0}}],
  ]) {
    let sent = 0;
    const {api, row, book} = setup(t, {
      request(opts, respond) {
        const req = new EventEmitter();
        req.end = () => {
          sent++;
          const stream = Readable.from([Buffer.from(JSON.stringify(payload))]);
          respond(Object.assign(stream, {statusCode, headers: {location: profile.url}}));
        };
        req.destroy = () => {};
        return req;
      },
    });
    const result = await api.test(api.save(profile).id, book);
    if (statusCode !== 200) assert.equal(result.ok, false);
    assert.ok(!JSON.stringify(result).includes(profile.apiKey));
    assert.equal(sent, 1);
    assert.equal(row.charges[0].status, 'unknown');
    assert.ok(row.blocked && row.reserved > 0);
  }
});

test('发出后取消立即断开，错误不泄露外部细节，未确认费用继续预占', async t => {
  const controller = new AbortController();
  let destroyed = false;
  const {api, book, row} = setup(t, {
    request() {
      const req = new EventEmitter();
      req.end = () => controller.abort(new Error(profile.apiKey));
      req.destroy = () => { destroyed = true; };
      return req;
    },
  });
  const result = await api.test(api.save(profile).id, book, controller.signal);
  assert.ok(destroyed);
  assert.equal(result.ok, false);
  assert.match(result.message, /取消|超时/);
  assert.ok(!JSON.stringify(result).includes(profile.apiKey));
  assert.equal(row.charges[0].status, 'unknown');
  assert.ok(row.reserved > 0);
});
