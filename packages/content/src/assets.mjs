/** Node tools use these URLs to locate this checkout's content and optional local preview. */
export function contentAssetPaths() {
  const root = new URL('../', import.meta.url);
  const knowledgeDirectory = new URL('knowledge/', root);
  return {
    root,
    roleActionsDirectory: new URL('role-actions/', root),
    storytellerRolesDirectory: new URL('storyteller-roles/', root),
    knowledgeDirectory,
    knowledgeManifest: new URL('manifest.json', knowledgeDirectory),
    fullRoleDirectory: new URL('full/roles/', knowledgeDirectory),
    localWikiDirectory: new URL('../../.data/wiki-reading/', root),
  };
}
