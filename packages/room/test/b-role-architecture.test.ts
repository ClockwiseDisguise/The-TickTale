import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

function sources(directory: string): string[] {
  return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?sources(path.join(directory,entry.name))
    :entry.name.endsWith('.ts')?[path.join(directory,entry.name)]:[]);
}

it('keeps supported experimental characters out of engine and room behavior and imports', () => {
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const files=['packages/core/src','packages/room/src','packages/communication/src'].flatMap(dir=>sources(path.join(root,dir)));
  files.push(path.join(root,'packages/protocol/src/dto/game.ts'),path.join(root,'apps/server/src/application/rooms/view-mapper.ts'));
  const findings:string[]=[];
  for(const file of files){
    const ast=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
    function visit(node:ts.Node):void {
      if(ts.isTypeNode(node))return;
      if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)&&/characters/.test(node.moduleSpecifier.text)) findings.push(path.relative(root,file)+': imports role implementation');
      if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&ts.isIdentifier(node.expression.expression)
        &&node.expression.expression.text==='z'&&['literal','enum'].includes(node.expression.name.text))return;
      if(ts.isStringLiteral(node)&&['goblin','king','choirboy','alsaahir','princess','harpy',
        'engineer','hatter','kazali','golem','banshee','vizier','organgrinder','leviathan',
        'cultleader','psychopath','boomdandy','alhadikhia','legion','lil-monsta','lilmonsta','summoner'].includes(node.text)) findings.push(path.relative(root,file)+': '+node.text);
      if(ts.isIdentifier(node)&&/(?:[Gg]oblin|[Cc]hoirboy|[Kk]ing)(?:Ability|Policy|Role|State|Check|Allowed|Eligible)$/.test(node.text)) findings.push(path.relative(root,file)+': '+node.text);
      if(ts.isIdentifier(node)&&/(?:[Aa]lsaahir|[Pp]rincess|[Hh]arpy)/.test(node.text)) findings.push(path.relative(root,file)+': '+node.text);
      if(ts.isIdentifier(node)&&/(?:[Ee]ngineer|[Hh]atter|[Kk]azali|[Gg]olem|[Bb]anshee|[Vv]izier|[Oo]rganGrinder|[Ll]eviathan)/.test(node.text)) findings.push(path.relative(root,file)+': '+node.text);
      if(ts.isIdentifier(node)&&/(?:[Cc]ultLeader|[Pp]sychopath|[Bb]oomdandy|[Aa]lHadikhia|[Ll]ilMonsta|[Ss]ummoner|[Ll]egion)/.test(node.text)) findings.push(path.relative(root,file)+': '+node.text);
      ts.forEachChild(node,visit);
    }
    visit(ast);
  }
  expect(findings).toEqual([]);
});
