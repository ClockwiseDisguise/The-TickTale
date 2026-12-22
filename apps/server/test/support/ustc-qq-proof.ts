// 仿照真实页面结构的本地假数据。各套件自行注入请求、时钟和身份仓库。
export const PROOF_CODE = '1234567890';
export const OTHER_PROOF_CODE = '1234567891';
export const QQ = '1000000001';
export const STUDENT_ID = 'PB0000001';

export function proofPage(proofCode: string, studentId: string, qq: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>QQ 证明</title></head>
<body>
<div style="font-size: 1.5em">
    <p>证明码：${proofCode}</p>
    <p>学号（或教工号）：${studentId}</p>
    <p>QQ 号：${qq}</p>
</div>
</body>
</html>`;
}

export function proofCodeFromUrl(url: string): string {
  return /\/p\/(\d{10})\//.exec(url)?.[1] ?? '';
}

export function htmlResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
