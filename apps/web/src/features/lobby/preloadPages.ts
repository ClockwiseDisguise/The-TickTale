/** Route chunks the lobby can prefetch so an exit transition never captures their loading state. */
let wikiReady = false;
let singlePlayerReady = false;

export const loadWikiPage = () => import('../wiki/WikiPage').then(module => { wikiReady = true; return module; });
export const loadSinglePlayerPage = () => import('../single-player/SinglePlayerPage').then(module => { singlePlayerReady = true; return module; });

export const isWikiPageReady = () => wikiReady;
export const isSinglePlayerPageReady = () => singlePlayerReady;
