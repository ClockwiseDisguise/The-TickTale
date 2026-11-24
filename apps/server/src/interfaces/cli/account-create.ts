import { emitKeypressEvents } from 'node:readline';
import { parseArgs } from 'node:util';
import { publicError } from '@ticktale/communication';
import { createAdministrator } from './administrator.js';
import { readServerConfig } from '../../infrastructure/env.js';

async function maskedPassword(): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Set TICKTALE_ACCOUNT_PASSWORD for noninteractive account creation.');
  emitKeypressEvents(process.stdin);
  const wasRaw = process.stdin.isRaw;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdout.write('Password: ');
  return new Promise((resolve, reject) => {
    let password = '';
    const finish = (error?: Error) => {
      process.stdin.off('keypress', keypress);
      process.stdin.setRawMode(wasRaw);
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error); else resolve(password);
    };
    const keypress = (text: string | undefined, key: { name?: string; ctrl?: boolean }) => {
      if (key.ctrl && key.name === 'c') { finish(new Error('Account creation cancelled.')); return; }
      if (key.name === 'return' || key.name === 'enter') { finish(); return; }
      if (key.name === 'backspace') {
        if (password) { password = [...password].slice(0, -1).join(''); process.stdout.write('\b \b'); }
      } else if (text && !key.ctrl && !/[\p{Cc}\p{Cf}]/u.test(text)) { password += text; process.stdout.write('*'.repeat([...text].length)); }
    };
    process.stdin.on('keypress', keypress);
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { username: { type: 'string' }, email: { type: 'string' }, 'display-name': { type: 'string' } }, strict: true });
  if (!values.username || !values.email || !values['display-name']) throw new Error('Usage: pnpm account:create --username USER --email EMAIL --display-name NAME');
  const password = process.env.TICKTALE_ACCOUNT_PASSWORD ?? await maskedPassword();
  const profile = await createAdministrator(readServerConfig(), { username: values.username, email: values.email, displayName: values['display-name'], password });
  console.log(`Account created: ${profile.username}`);
}
void main().catch(error => {
  // Domain and storage errors never print submitted credentials or connection details.
  const safe = publicError(error);
  const message = error instanceof Error && /^(Usage:|Set TICKTALE_ACCOUNT_PASSWORD|Account creation)/.test(error.message) ? error.message : `${safe.code}: ${safe.message}`;
  console.error(message);
  process.exitCode = 1;
});
