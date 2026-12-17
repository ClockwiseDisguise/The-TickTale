/** 大厅按当前选项预加载页面代码。 */
let wikiReady = false;

export const loadWikiPage = () => import('../wiki/WikiPage').then(module => { wikiReady = true; return module; });
export const loadSimulationWorkspace = () => import('../single-player/SimulationWorkspace');

export const isWikiPageReady = () => wikiReady;
