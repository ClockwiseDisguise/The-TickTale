import type { Category } from '../../shared/roles/catalog';

export interface ImageTheme {
  name: string;
  frame?: string;
  paper: string;
  ink: string;
  title: string;
  accent: string;
  summary: string;
  rail: string;
  nightText: string;
  nightMark: string;
  factions: Record<Category, string>;
}

export const imageThemes = {
  folio: {
    name: '鸦影钟楼', frame: '/art/script-folio.webp',
    paper: '#fff2df', ink: '#2e2022', title: '#572339', accent: '#aa7e46', summary: '#714634',
    rail: '#572339', nightText: '#fff2df', nightMark: '#f4d9a1',
    factions: { townsfolk: '#105483', outsider: '#126086', minion: '#972526', demon: '#81152b' },
  },
  astral: {
    name: '月夜星盘', frame: '/art/script-astral.webp',
    paper: '#0b142b', ink: '#f1f2f9', title: '#ffdda0', accent: '#d1a361', summary: '#ffe9bd',
    rail: '#080f20', nightText: '#fff2df', nightMark: '#ffdda0',
    factions: { townsfolk: '#95ceff', outsider: '#83e2d3', minion: '#ffac92', demon: '#ff899b' },
  },
  wash: {
    name: '松鹤烟岚', frame: '/art/script-wash.webp',
    paper: '#fdf4e3', ink: '#202d2b', title: '#17463f', accent: '#ac432c', summary: '#704d33',
    rail: '#0e403b', nightText: '#fff7e6', nightMark: '#f8d395',
    factions: { townsfolk: '#184c68', outsider: '#146255', minion: '#a3361d', demon: '#821b32' },
  },
  print: {
    name: '白底打印',
    paper: '#ffffff', ink: '#141414', title: '#151b21', accent: '#646a70', summary: '#2b3035',
    rail: '#ffffff', nightText: '#202020', nightMark: '#343434',
    factions: { townsfolk: '#153d60', outsider: '#11483f', minion: '#782215', demon: '#631228' },
  },
} satisfies Record<string, ImageTheme>;

export interface ScriptImageOptions {
  theme: keyof typeof imageThemes;
  columns: 1 | 2;
  grouped: boolean;
  showNights: boolean;
  showJinxes: boolean;
  author: string;
}

export const defaultImageOptions: ScriptImageOptions = {
  theme: 'folio', columns: 2, grouped: true, showNights: true, showJinxes: true, author: '',
};

const imageKey = (id: string) => 'ticktale.workshop.image.v1.' + id;

// 版式只留在此浏览器，不进入房间剧本、账号接口或集石 JSON。
export function readImageOptions(id?: string): ScriptImageOptions {
  if (!id) return defaultImageOptions;
  try {
    const data = JSON.parse(localStorage.getItem(imageKey(id)) ?? 'null');
    if (data && typeof data.theme === 'string' && Object.hasOwn(imageThemes, data.theme) && (data.columns === 1 || data.columns === 2) &&
      [data.grouped, data.showNights, data.showJinxes].every(value => typeof value === 'boolean') &&
      typeof data.author === 'string' && data.author.length <= 20) {
      const { theme, columns, grouped, showNights, showJinxes, author } = data;
      return { theme, columns, grouped, showNights, showJinxes, author };
    }
  } catch { /* 存储不可用或旧数据损坏时仍可编辑。 */ }
  return defaultImageOptions;
}

export function saveImageOptions(id: string, options?: ScriptImageOptions) {
  try {
    if (options) localStorage.setItem(imageKey(id), JSON.stringify(options));
    else localStorage.removeItem(imageKey(id));
    return true;
  } catch { return false; }
}
