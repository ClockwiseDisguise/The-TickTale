import {createCipheriv, createDecipheriv, randomBytes, randomUUID} from 'node:crypto';
import {lookup as dnsLookup} from 'node:dns/promises';
import {existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {request as httpsRequest} from 'node:https';
import {BlockList, isIP} from 'node:net';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {LabError, check} from './store.mjs';

// A separate local key protects the encrypted profiles file. Neither file is public.
function profileStore(dir) {
  const path = join(dir, 'providers.enc');
  const keyPath = join(dir, 'providers.key');
  function read() {
    if (!existsSync(path)) return [];
    try {
      const data = readFileSync(path);
      const decipher = createDecipheriv('aes-256-gcm', readFileSync(keyPath), data.subarray(0, 12));
      decipher.setAuthTag(data.subarray(-16));
      return JSON.parse(Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString());
    } catch {
      throw new LabError('无法读取本地接口配置，请检查加密文件和本机密钥');
    }
  }
  function write(rows) {
    const temp = path + '.' + randomUUID();
    const options = {flag: 'wx', mode: 0o600, flush: true};
    try {
      mkdirSync(dir, {recursive: true, mode: 0o700});
      if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32), options);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', readFileSync(keyPath), iv);
      const data = Buffer.concat([iv, cipher.update(JSON.stringify(rows)), cipher.final(), cipher.getAuthTag()]);
      writeFileSync(temp, data, options);
      renameSync(temp, path);
    } catch {
      try { unlinkSync(temp); } catch { /* No temporary file to remove. */ }
      throw new LabError('无法保存本地接口配置，请检查目录权限和可用空间');
    }
  }
  return {read, write};
}

const special = new BlockList();
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '168.63.129.16/32', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [network, prefix] = range.split('/');
  special.addSubnet(network, Number(prefix), isIP(network) === 4 ? 'ipv4' : 'ipv6');
}
const unicast6 = new BlockList();
unicast6.addSubnet('2000::', 3, 'ipv6');
function requirePublic(ip) {
  const family = isIP(ip);
  const allowed = family === 4 ? !special.check(ip, 'ipv4')
    : family === 6 && !ip.includes('%') && unicast6.check(ip, 'ipv6') && !special.check(ip, 'ipv6');
  check(allowed, '接口只能连接公网地址');
}

function hostname(url) {
  return url.hostname.replace(/^\[|\]$|\.$/g, '');
}
const openAIChat = 'https://api.openai.com/v1/chat/completions';
// The lab always sends messages, including for profiles saved with OpenAI's legacy text path.
function chatAddress(url) {
  return url === 'https://api.openai.com/v1/completions' ? openAIChat : url;
}
function validateResolution(url, address) {
  // Some desktop VPNs map DNS into the benchmarking range. Only this fixed HTTPS
  // endpoint can use such a mapping. dispatch still pins the IP and verifies SNI/TLS.
  if (url.href === openAIChat && isIP(address) === 4 && /^198\.(18|19)\./.test(address)) return;
  requirePublic(address);
}
function endpoint(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const url = URL.parse(text);
  check(url?.protocol === 'https:' && /^https:\/\/[^/]/i.test(text) && !/[\s\\?#@]/.test(text)
    && !url.username && !url.password && url.pathname !== '/' && url.href.length <= 2048,
  '请填写完整 HTTPS 接口地址，不能包含账号、查询参数或片段');
  const host = hostname(url);
  if (isIP(host)) requirePublic(host);
  else check(host.includes('.') && host.split('.').every(label => /^[a-z0-9-]{1,63}$/.test(label))
    && !/\.(localhost|local|internal|intranet|lan|home|home\.arpa|corp)$/.test(host)
    && !['metadata.goog', 'metadata.tencentyun.com'].includes(host), '接口必须使用公网地址');
  return new URL(chatAddress(url.href));
}

function price(value) {
  if (value == null || value === '') return null;
  check(Number.isFinite(value) && value > 0, '每百万 tokens 的单价必须是正数');
  return value;
}
function amountFen(profile, input, output) {
  const fen = Math.ceil((input * profile.inputPrice + output * profile.outputPrice) / 10_000);
  return Number.isSafeInteger(fen) && fen > 0 ? fen : null;
}
function expose({id, name, url, model, apiKey, inputPrice, outputPrice}) {
  return {id, name, url: chatAddress(url), model, hasKey: Boolean(apiKey), inputPrice, outputPrice};
}
function required(rows, id) {
  const profile = rows.find(row => row.id === id);
  check(profile, '找不到所选接口，请重新选择');
  return profile;
}

function prepare(profile, init, host) {
  const data = JSON.parse(init.body);
  const limit = data.max_completion_tokens ?? data.max_tokens;
  check(init.method === 'POST' && !data.stream && Number.isSafeInteger(limit) && limit > 0
    && Array.isArray(data.messages) && data.messages.length
    && data.messages.every(item => ['system', 'user', 'assistant'].includes(item?.role) && typeof item.content === 'string'),
  '请求需要有效的对话消息和输出上限');
  // Only forward the text chat fields supported by the game. No caller credentials, tools or extra samples.
  const body = JSON.stringify({
    model: profile.model, messages: data.messages.map(({role, content}) => ({role, content})),
    ...(data.max_completion_tokens != null ? {max_completion_tokens: limit} : {max_tokens: limit, temperature: data.temperature}),
    thinking: host === 'api.openai.com' ? undefined : data.thinking,
    reasoning_effort: data.reasoning_effort, response_format: data.response_format, stream: false,
  });
  // Reserve conservatively on the final UTF-8 payload, then round the provider's usage up to whole fen.
  const estimate = amountFen(profile, Buffer.byteLength(body), limit);
  check(estimate, '无法计算本次请求的预占金额，请检查单价和输出上限');
  return {body, estimate};
}

async function cancellable(signal, run) {
  const error = new LabError('接口请求已取消或超时');
  if (signal.aborted) throw error;
  let cancel;
  const aborted = new Promise((_, reject) => { cancel = () => reject(error); });
  signal.addEventListener('abort', cancel, {once: true});
  try { return await Promise.race([aborted, run()]); }
  finally { signal.removeEventListener('abort', cancel); }
}

async function readResponse(response) {
  const status = response.statusCode;
  check(status < 300 || status >= 400, '接口返回重定向，已拒绝跳转');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response) {
    bytes += chunk.length;
    check(bytes <= 2_097_152, '接口响应过大，已断开连接');
    chunks.push(chunk);
  }
  try { return {status, data: JSON.parse(Buffer.concat(chunks).toString())}; }
  catch {
    if (status < 200 || status >= 300) return {status};
    throw new LabError('接口没有返回有效的 JSON');
  }
}

const failureHints = new Map([
  ['invalid_api_key', '密钥无效或已撤销'],
  ['insufficient_quota', '账户可用额度不足'],
  ['model_not_found', '模型不存在或此密钥没有访问权限'],
  ['unsupported_country_region_territory', '当前网络所在地区不受支持'],
  ['rate_limit_exceeded', '请求频率或用量达到限制'],
  ['unsupported_parameter', '模型不支持此请求参数'],
  ['unsupported_value', '模型不支持此参数值'],
  ['billing_hard_limit_reached', '账户已达到消费上限'],
  ['invalid_request_error', '请检查模型与接口格式'],
]);

async function dispatch(request, url, address, profile, body, signal) {
  const host = hostname(url);
  let req;
  try {
    return await cancellable(signal, () => new Promise((resolve, reject) => {
      // The socket connects to the checked IP. Host and TLS still verify the configured name.
      req = request({
        hostname: address, port: url.port || 443, path: url.pathname, method: 'POST',
        servername: isIP(host) ? '' : host, rejectUnauthorized: true, agent: false,
        headers: {
          Host: url.host, Authorization: 'Bearer ' + profile.apiKey,
          'Content-Type': 'application/json', Accept: 'application/json', 'Content-Length': Buffer.byteLength(body),
        },
      }, response => readResponse(response).then(resolve, reject));
      req.on('error', reject);
      req.end(body);
    }));
  } finally {
    req?.destroy();
  }
}

function usageOf(raw) {
  const {prompt_tokens, completion_tokens, prompt_tokens_details, prompt_cache_hit_tokens} = raw ?? {};
  if (!Number.isSafeInteger(prompt_tokens) || prompt_tokens <= 0
    || !Number.isSafeInteger(completion_tokens) || completion_tokens < 0) return null;
  const usage = {prompt_tokens, completion_tokens};
  const cached = prompt_tokens_details?.cached_tokens ?? prompt_cache_hit_tokens;
  if (Number.isSafeInteger(cached) && cached >= 0 && cached <= prompt_tokens) {
    usage.prompt_tokens_details = {cached_tokens: cached};
  }
  return usage;
}
function safeError(error) {
  return error instanceof LabError ? error : new LabError('接口请求失败，请检查地址、网络和接口设置');
}

// Gateways only use the all-address overload, including when a diagnostic resolver is injected.
/** @type {(host: string, options: {all: true}) => Promise<import('node:dns').LookupAddress[]>} */
const resolveAll = dnsLookup;

export function createProviders(dataDir, {allowNetwork = false, lookup = resolveAll, request = httpsRequest, timeoutMs = 60_000} = {}) {
  const store = profileStore(dataDir);
  function save(input) {
    const rows = store.read();
    check(input && typeof input.name === 'string' && typeof input.model === 'string', '请填写接口名称和模型');
    const previous = input.id ? required(rows, input.id) : null;
    const name = input.name.trim(), model = input.model.trim(), url = endpoint(input.url).href;
    check(name && name.length <= 100 && model && model.length <= 256 && !/[\x00-\x1f\x7f]/.test(name + model),
      '接口名称或模型无效，请检查长度和内容');
    check(input.apiKey == null || typeof input.apiKey === 'string', '接口密钥格式无效');
    const key = input.apiKey?.trim();
    check(!key || /^[\x21-\x7e]{1,4096}$/.test(key), '接口密钥格式无效');
    if (previous?.apiKey && chatAddress(previous.url) !== url) {
      check(key && key !== previous.apiKey, '更换接口地址时请填写新密钥，不能沿用原密钥');
    }
    const row = {
      id: previous?.id ?? randomUUID(), name, url, model, apiKey: key || previous?.apiKey || '',
      inputPrice: price(input.inputPrice), outputPrice: price(input.outputPrice),
    };
    if (previous) rows[rows.indexOf(previous)] = row;
    else rows.push(row);
    store.write(rows);
    return expose(row);
  }
  function remove(id) {
    const rows = store.read();
    const current = required(rows, id);
    store.write(rows.filter(row => row !== current));
    return true;
  }
  function gateway(id, ledger) {
    check(allowNetwork === true, '未开启真实接口调用');
    const profile = required(store.read(), id);
    check(profile.apiKey, '请先填写接口密钥');
    check(profile.inputPrice && profile.outputPrice, '请先填写输入和输出单价');
    const url = endpoint(profile.url);
    const host = hostname(url);
    async function fetch(_url, init) {
      try {
        const timeout = AbortSignal.timeout(timeoutMs);
        const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        const {body, estimate} = prepare(profile, init, host);
        const records = isIP(host) ? [{address: host}]
          : await cancellable(signal, () => lookup(host, {all: true}));
        check(records.length > 0, '无法解析接口地址');
        for (const record of records) validateResolution(url, record.address);
        check(isDeepStrictEqual(required(store.read(), id), profile), '接口配置已更改，请重新启动测试');
        check(!signal.aborted, '接口请求已取消或超时');
        const settle = ledger.reserve(estimate);
        let actual = null;
        try {
          const {status, data} = await dispatch(request, url, records[0].address, profile, body, signal);
          if (status < 200 || status >= 300) {
            const hint = failureHints.get(data?.error?.code) ?? failureHints.get(data?.error?.type);
            return new Response(hint ?? null, {status});
          }
          const usage = usageOf(data?.usage);
          if (usage) actual = amountFen(profile, usage.prompt_tokens, usage.completion_tokens);
          const content = data?.choices?.[0]?.message?.content;
          check(typeof content === 'string' && content.trim() && !content.includes(profile.apiKey), '接口没有返回可用的对话内容');
          return Response.json({choices: [{message: {role: 'assistant', content}}], usage}, {status});
        } finally {
          settle(actual);
        }
      } catch (error) {
        throw safeError(error);
      }
    }
    return {model: profile.model, url: url.href, fetch};
  }
  async function test(id, ledger, signal) {
    try {
      const client = gateway(id, ledger);
      const luna = client.url === openAIChat && client.model === 'gpt-6-luna';
      const reasoning = /^(?:openai\/)?(?:gpt-(?:[5-9]|\d{2,})|o[134](?:$|[-.]))/i.test(client.model);
      const response = await client.fetch('', {
        method: 'POST', signal,
        body: JSON.stringify({
          messages: [{role: 'user', content: '请只回复 OK。'}],
          ...(luna ? {max_completion_tokens: 16, reasoning_effort: 'none'}
            : reasoning ? {max_completion_tokens: 256} : {max_tokens: 64}),
        }),
      });
      if (!response.ok) return {ok: false, status: response.status,
        message: '接口返回 HTTP ' + response.status + '，' + (await response.text() || '请检查接口配置')};
      const {usage, choices} = await response.json();
      if (!usage) return {ok: false, message: '接口已响应，但缺少有效用量，已保留预占金额'};
      const repliedOK = /^OK[。.!！]?$/i.test(choices[0].message.content.trim());
      return {ok: true, status: response.status, message: repliedOK ? '接口连接成功，模型回复 OK' : '接口连接成功，模型返回了文本', usage};
    } catch (error) {
      return {ok: false, message: safeError(error).message};
    }
  }
  return {list: () => store.read().map(expose), save, remove, gateway, test};
}
