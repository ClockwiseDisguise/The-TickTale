import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { officialCharacters } from '../../characters/src/index.js';

function sources(directory: string): string[] {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => entry.isDirectory()
    ? sources(path.join(directory, entry.name)) : entry.name.endsWith('.ts') ? [path.join(directory, entry.name)] : []);
}
const root = fileURLToPath(new URL('../../../', import.meta.url));

it('keeps day admission and knowledge projection independent of character identifiers and private state keys', () => {
  const identifiers = new Set(officialCharacters.map(character => character.id));
  const files = [
    ...sources(path.join(root, 'packages/core/src/day')),
    ...sources(path.join(root, 'packages/core/src/engine')),
    ...['grimoire-access.ts', 'day-abilities.ts', 'game-command.ts', 'game-session.ts', 'room-manager.ts'].map(file => path.join(root, 'packages/room/src', file)),
    path.join(root, 'packages/protocol/src/dto/game.ts'),
    path.join(root, 'packages/communication/src/ports.ts'),
    path.join(root, 'apps/server/src/application/rooms/view-mapper.ts'),
  ];
  const findings: string[] = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node): void {
      if (ts.isTypeNode(node)) return;
      // Wire discriminator/status labels are data; arbitrary-plugin transport is tested separately.
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'z'
        && ['literal', 'enum'].includes(node.expression.name.text)) return;
      if (ts.isStringLiteral(node) && identifiers.has(node.text)) {
        const line = ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;
        findings.push(path.relative(root, file) + ':' + line + ': ' + node.text);
      }
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'usesRemaining' && !ts.isDeleteExpression(node.parent)) {
        findings.push(path.relative(root, file) + ': host reads a plugin resource key');
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
  }
  expect(findings).toEqual([]);
});

it('keeps grimoire authority and presentation free of role identity predicates',()=>{
 const paths=['packages/room/src/grimoire-access.ts','packages/core/src/plugin/grimoire.ts','packages/core/src/engine/context.ts','packages/protocol/src/dto/game.ts','apps/web/src/features/game/panels/GrimoirePanel.tsx'];
 for(const file of paths){const source=fs.readFileSync(path.join(root,file),'utf8');
 expect(source).not.toMatch(/(?:role|roleId)\s*[!=]==?\s*['"](?:spy|drunk|lunatic)['"]/);
 }
});
