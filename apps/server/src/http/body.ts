import type { IncomingMessage } from 'node:http';
import { HttpError } from './errors.js';

/** 只接受 JSON 对象；先看 Content-Length，再在流式读取中按实际字节兜底。 */
export async function readJsonBody(req: IncomingMessage, limitBytes: number): Promise<unknown> {
  const contentType = req.headers['content-type'];
  if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'invalid-request', 'content-type must be application/json');
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limitBytes) {
    req.resume();
    throw new HttpError(413, 'invalid-request', 'request body is too large');
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > limitBytes) throw new HttpError(413, 'invalid-request', 'request body is too large');
    chunks.push(buffer);
  }
  if (size === 0) throw new HttpError(400, 'invalid-request', 'request body is required');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid-request', 'request body must be valid JSON');
  }
}
