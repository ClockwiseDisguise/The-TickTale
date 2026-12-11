import { AccountError } from '@ticktale/accounts';
import type {
  AdmissionContext, AdmissionGrant, AdmissionOutcome, AdmissionPlugin, AdmissionPluginDescriptor,
  AdmissionRejectionCode, AdmissionRequest, RegistrationSubjectRepository, SubjectDigest,
} from '@ticktale/accounts';
import type { Logger } from '../logger.js';

const PLUGIN_ID = 'ustc-qq-proof';
const VERSION = '1.0.0';
const DEFAULT_OUTBOUND_INTERVAL_MS = 1_000;
/** 站点要求相邻两次请求间隔至少 1 秒：插件自己兜住下限，不依赖 env 或宿主装配的校验。 */
const MIN_OUTBOUND_INTERVAL_MS = 1_000;
const DEFAULT_SUBJECT_TTL_MS = 10 * 60 * 1_000;
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_QUEUED_REQUESTS = 1;
/**
 * 排队等待的上界：间隔被误配成几十分钟时，不能让请求挂着占住连接与准入限流额度，
 * 超过这个等待时长直接按限流处理。
 */
const MAX_GATE_WAIT_MS = 5_000;
const MAX_VALUE_LENGTH = 64;

/** 只接受 10 位码：6 位码空间只有 10^6，在 1 req/s 的出站节流下仍可被长期枚举。 */
const PROOF_CODE_PATTERN = /^\d{10}$/;
const PAGE_QQ_PATTERN = /^\d{5,12}$/;
/** 掩码与教工号都落在这条正则之外：前缀超过 4 位、含非字母数字或数字位数不对都不是学号形态。 */
const STUDENT_ID_PATTERN = /^[A-Za-z]{0,4}\d{6,12}$/;
const HTML_CONTENT_TYPE_PATTERN = /^\s*text\/html\s*(;|$)/i;
/** 取值里出现控制字符说明页面结构已变，按不可用处理，不能让它参与身份判定。 */
const UNSAFE_VALUE_PATTERN = /[\u0000-\u001F\u007F]/;

/**
 * 标签文本按实测页面固定（全角冒号）；取值读到下一个 `<` 或换行为止，且必须紧跟 `</p>`（允许中间空白）。
 * 只读到第一个 `<` 不够：站点若把学号拆进内联标签（如 `PB2515<b>173</b>`），截断值仍匹配学号正则，
 * 会静默变成 subject。要求行尾闭合后，结构一变就表现为不可用，而不是把半个身份当成完整身份。
 * 不引入 HTML 解析器：结构一变就表现为不可用，而不是把任意标签内容当成身份。
 */
const PROOF_CODE_LINE = /证明码[ \t]*：[ \t]*([^<\r\n]*)[ \t\r\n]*<\/p>/;
const STUDENT_ID_LINE = /学号（或教工号）[ \t]*：[ \t]*([^<\r\n]*)[ \t\r\n]*<\/p>/;
const QQ_LINE = /QQ[ \t]*号[ \t]*：[ \t]*([^<\r\n]*)[ \t\r\n]*<\/p>/;

const DESCRIPTOR: AdmissionPluginDescriptor = {
  id: PLUGIN_ID,
  version: VERSION,
  title: '中国科学技术大学学号验证',
  fields: [
    {
      name: 'proofCode', label: '证明码', required: true, maxLength: 10, inputMode: 'numeric',
      hint: '在 qq.ustc.life 生成证明码，并选择展示完整学号（10 位证明码）',
    },
    {
      name: 'qq', label: 'QQ 号', required: true, maxLength: 12, inputMode: 'numeric',
      hint: '须与证明页展示的 QQ 号一致',
    },
    {
      name: 'studentId', label: '学号', required: true, maxLength: 32,
      hint: '须与证明页展示的完整学号一致',
    },
  ],
};

export interface UstcQqProofAdmissionPluginDeps {
  readonly subjects: RegistrationSubjectRepository;
  /** 缺失时插件照常装配，但 admit 一律不可用：不降级成明文或无盐摘要。 */
  readonly digest?: SubjectDigest;
  readonly outboundIntervalMs?: number;
  readonly subjectTtlMs?: number;
  readonly fetch?: typeof fetch;
  readonly logger?: Logger;
}

interface ProofPageFields {
  readonly proofCode: string;
  readonly studentId: string;
  readonly qq: string;
}

type ProofPageResult =
  | { readonly kind: 'page'; readonly html: string }
  | { readonly kind: 'rejected'; readonly code: AdmissionRejectionCode };

export function createUstcQqProofAdmissionPlugin(deps: UstcQqProofAdmissionPluginDeps): AdmissionPlugin {
  const digest = deps.digest;
  const subjectTtlMs = deps.subjectTtlMs ?? DEFAULT_SUBJECT_TTL_MS;
  // 走一层调用而不是直接持有引用：undici 的 fetch 依赖 globalThis 作为接收者。
  const fetchProofPage: typeof fetch = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const gate = createOutboundGate(deps.outboundIntervalMs ?? DEFAULT_OUTBOUND_INTERVAL_MS);

  /** 证明码、QQ 与学号是 bearer 凭据与身份信息，任何级别都不进日志；只留插件 id、结果码与摘要。 */
  function log(result: string, subjectDigest?: string): void {
    deps.logger?.info(subjectDigest === undefined
      ? `admission plugin ${PLUGIN_ID} result=${result}`
      : `admission plugin ${PLUGIN_ID} result=${result} subject=${subjectDigest}`);
  }

  function reject(code: AdmissionRejectionCode): AdmissionOutcome {
    // 宿主 logger 抛错不能把 400/429/503 变成 500：拒绝路径上日志只是审计旁路。
    try {
      log(code);
    } catch {}
    return { status: 'rejected', code };
  }

  return {
    descriptor: DESCRIPTOR,
    async admit(request: AdmissionRequest, context: AdmissionContext): Promise<AdmissionOutcome> {
      // 缺密钥时连出站都不做：降级成明文或无盐摘要会让「一学号一账号」彻底失效。
      if (!digest) return reject('admission-unavailable');

      const credentials = request.credentials;
      const proofCode = (credentials.proofCode ?? '').trim();
      // 证明码先过格式再进固定模板：用户输入永远决定不了主机与路径，SSRF 面从根上消除。
      if (!PROOF_CODE_PATTERN.test(proofCode)) return reject('admission-invalid');

      if (!(await gate.acquire())) return reject('admission-rate-limited');

      const page = await loadProofPage(fetchProofPage, proofCode);
      if (page.kind === 'rejected') return reject(page.code);

      const fields = parseProofPage(page.html);
      // 三行取不全、证明码对不上或 QQ 形态不对，都是站点改版或串页，一律按不可用而不是按身份失败。
      if (!fields || fields.proofCode !== proofCode || !PAGE_QQ_PATTERN.test(fields.qq)) {
        return reject('admission-unavailable');
      }

      // 完整学号判定必须先于一致性比对：掩码与教工号是「证明不足」，不是「填错」。
      if (!STUDENT_ID_PATTERN.test(fields.studentId)) return reject('admission-incomplete');
      const subject = normalizeStudentId(fields.studentId);

      const qq = (credentials.qq ?? '').trim();
      const studentId = normalizeStudentId(credentials.studentId ?? '');
      if (qq !== fields.qq || studentId !== subject) return reject('admission-mismatch');

      const subjectDigest = digest.compute(PLUGIN_ID, subject);
      let id: string;
      try {
        // claim 必须是最后一步：它之后不能再有会抛错的操作，否则会留下 10 分钟的孤儿占位行。
        ({ id } = await deps.subjects.claim(PLUGIN_ID, VERSION, subjectDigest, context.now(), subjectTtlMs));
      } catch (error) {
        // 只有「subject 已被占用」是本插件的对外拒绝，必须走 AdmissionOutcome 而不是抛错：
        // 抛错只有 HTTP 宿主能兜成 409，其他宿主会漏成 500。入参非法与存储故障原样抛出。
        if (error instanceof AccountError && error.code === 'admission-already-used') {
          return reject('admission-already-used');
        }
        throw error;
      }
      try {
        log('admitted', subjectDigest);
      } catch {}
      return { status: 'admitted', grant: createSubjectGrant(deps.subjects, id, context.now) };
    },
  };
}

/** 站点只要求学号与 QQ 一致；本插件另加「前缀统一大写」，让用户大小写输入与页面同形。 */
function normalizeStudentId(value: string): string {
  return value.trim().toUpperCase();
}

function createSubjectGrant(
  subjects: RegistrationSubjectRepository,
  id: string,
  now: () => number,
): AdmissionGrant {
  return {
    // 窗口判定必须与 claim 同一时钟；confirm 的失败原样抛出，上层靠它记 error 日志告警。
    async bind(accountId) { await subjects.bind(id, accountId, now()); },
    async confirm() { await subjects.confirm(id); },
    async release() { await subjects.release(id); },
  };
}

/**
 * 单进程串行节流：相邻两次出站的起点间隔不小于 intervalMs，等待位只有一个。
 * 等待位之外直接判限流，是因为每个等待最多只等一个间隔，再多只会把上游打成持续压力。
 * 导出与 `clock` 参数只为测试：不注入时钟就只能靠真实定时器做断言，间隔断言会 flaky。
 */
export function createOutboundGate(
  intervalMs: number,
  clock: () => number = Date.now,
): { acquire(): Promise<boolean> } {
  // 站点硬约束是 1 秒：即使 deps 或 env 给了更小的值，也在这里兜住，不把下限交给别人。
  const interval = Math.max(MIN_OUTBOUND_INTERVAL_MS, intervalMs);
  let nextAllowedAt = 0;
  let waiting = 0;
  return {
    async acquire() {
      const now = clock();
      // 快路径同样要求没有等待者：到期瞬间新请求若抢在等待者前面放行，
      // 等待者醒来后又不能再判定，两次出站的间隔会被压到远小于站点要求。
      if (nextAllowedAt <= now && waiting === 0) {
        nextAllowedAt = now + interval;
        return true;
      }
      if (waiting >= MAX_QUEUED_REQUESTS) return false;
      const waitMs = nextAllowedAt - now;
      // 误配的长间隔不能把请求挂住：连接与准入限流额度都要立刻还回去。
      if (waitMs > MAX_GATE_WAIT_MS) return false;
      waiting += 1;
      try {
        await new Promise<void>((resolve) => { setTimeout(resolve, waitMs); });
      } finally {
        waiting -= 1;
      }
      // 醒来后重新判定：定时器抖动或被别的请求抢先时宁可限流，也绝不为了放行破坏间隔。
      const wokeAt = clock();
      if (nextAllowedAt > wokeAt) return false;
      // 按实际出站时刻推算下一个可用时刻：定时器抖动不会让相邻请求贴得比站点要求更近。
      nextAllowedAt = wokeAt + interval;
      return true;
    },
  };
}

async function loadProofPage(fetchProofPage: typeof fetch, proofCode: string): Promise<ProofPageResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    // 固定模板：证明码已过 /^\d{10}$/，用户给不出主机与路径。
    const response = await fetchProofPage(`https://qq.ustc.life/p/${proofCode}/`, {
      method: 'GET', redirect: 'manual', signal: controller.signal, headers: { accept: 'text/html' },
    });
    if (response.status === 302) {
      discardBody(response);
      // 只有 location 恰为 / 才是站点的「不存在或已过期」；网关或维护跳转不能误报成凭据无效。
      return {
        kind: 'rejected',
        code: response.headers.get('location') === '/' ? 'admission-invalid' : 'admission-unavailable',
      };
    }
    if (response.status === 429) {
      discardBody(response);
      return { kind: 'rejected', code: 'admission-rate-limited' };
    }
    if (response.status !== 200) {
      discardBody(response);
      return { kind: 'rejected', code: 'admission-unavailable' };
    }
    if (!HTML_CONTENT_TYPE_PATTERN.test(response.headers.get('content-type') ?? '')) {
      discardBody(response);
      return { kind: 'rejected', code: 'admission-unavailable' };
    }
    const html = await readLimitedText(response);
    return html === null ? { kind: 'rejected', code: 'admission-unavailable' } : { kind: 'page', html };
  } catch {
    // 超时、中止与网络错误一律不可用：上游细节不能进日志或响应。
    return { kind: 'rejected', code: 'admission-unavailable' };
  } finally {
    clearTimeout(timeout);
  }
}

function discardBody(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

/** 超限按不可用处理：站点被换成大页面时不能把整页读进内存。 */
async function readLimitedText(response: Response): Promise<string | null> {
  const body = response.body;
  // 没有可读流时不退回整页 text()：那与「不把整页读进内存」相悖，一律按不可用处理。
  if (!body) return null;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function readLineValue(html: string, pattern: RegExp): string | null {
  const raw = pattern.exec(html)?.[1];
  if (raw === undefined) return null;
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_VALUE_LENGTH || UNSAFE_VALUE_PATTERN.test(value)) return null;
  return value;
}

function parseProofPage(html: string): ProofPageFields | null {
  const proofCode = readLineValue(html, PROOF_CODE_LINE);
  const studentId = readLineValue(html, STUDENT_ID_LINE);
  const qq = readLineValue(html, QQ_LINE);
  if (proofCode === null || studentId === null || qq === null) return null;
  return { proofCode, studentId, qq };
}
