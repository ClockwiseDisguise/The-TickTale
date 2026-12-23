import { useId, useState } from 'react';
import { BookOpen, Check, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { publicRoleAssetId } from '@ticktale/content/roles';
import type { CustomScriptDto, ScriptDto } from '@ticktale/protocol';
import { BASE_SCRIPTS, CUSTOM_SCRIPT_ICON, SCRIPTS, scriptById, type ScriptPreset } from '../../../shared/roles/catalog';
import { Modal } from '../../../shared/ui/Modal';
import { notify } from '../../../shared/ui/useToast';
import { ScriptFavoriteButton } from '../../scripts/ScriptFavoriteButton';
import { playerRange, workshopPlayerLimit } from '../../scripts/roles';
import { useScriptPreferences } from '../../scripts/useScriptPreferences';
import type { RoomSnapshot } from '../model';
import { ScriptOrder } from './ScriptOrder';
import { ScriptInfo } from '../room/ScriptInfo';
import { RoomScriptTools } from './RoomScriptEditor';
import '../../single-player/guest.css';
import './script-picker.css';

type Option = ScriptDto & { icon: string; unavailable: string; preset?: ScriptPreset };
const filters = [
  { id: 'all', label: '全部' },
  { id: 'mine', label: '我的剧本' },
  { id: 'favorites', label: '收藏' },
] as const;

type PickerProps = {
  guest?: boolean;
  snapshot: RoomSnapshot;
  mode: 'storyteller' | 'ai';
  disabled: boolean;
  library?: CustomScriptDto[];
  libraryError: string;
  onSaved(script: CustomScriptDto): void;
  onSelect(script: ScriptDto): void;
};

function scriptOptions({ snapshot, mode, library }: PickerProps): Option[] {
  const enabled = snapshot.roles.filter(role => role.enabled);
  const presets = SCRIPTS.map(preset => {
    const { id, name, icon, minPlayers, maxPlayers, roles: roster, kind } = preset;
    const roles = enabled.filter(role => roster.includes(role.icon)).map(role => role.id);
    const available = mode === 'ai' ? roster.every(role => snapshot.network.enabledRoleIds.includes(role))
      : kind === 'base' ? roles.length > 0 : roles.length === roster.length;
    const unavailable = available ? '' : !roles.length ? `《${name}》的角色全部被禁用，无法选择。`
      : `《${name}》包含已禁用的角色，无法选择。`;
    return { id, name, icon, roles, minPlayers, maxPlayers, unavailable, preset };
  });
  const custom = library?.map(script => {
    const { id, name, roles, minPlayers } = script;
    const available = roles.every(roleId => enabled.some(role => role.id === roleId));
    const limit = available ? workshopPlayerLimit(script) : null;
    return { id, name, roles, minPlayers, maxPlayers: limit ?? script.maxPlayers, icon: CUSTOM_SCRIPT_ICON,
      unavailable: !available ? `《${name}》包含当前版本未注册或已禁用的角色，无法选择。`
        : limit === null ? `《${name}》暂无可用人数，请先在剧本工坊调整角色。` : '' };
  });
  return [...presets, ...(custom ?? [])];
}

// 工坊独占的剧本可原地编辑。房间快照仍保留上一次选用时的角色和人数。
function currentOption(script: RoomSnapshot['script'], byId: Map<string, Option>) {
  if (!script) return;
  const id = scriptById(script.id)?.id ?? script.id;
  const option = byId.get(id);
  if (!option || option.minPlayers !== script.minPlayers || option.maxPlayers > script.maxPlayers) return;
  if (option.name !== script.name && option.preset?.originalName !== script.name) return;
  const roles = new Set(script.roles.map(publicRoleAssetId));
  if (roles.size === option.roles.length && option.roles.every(role => roles.has(role))) return option;
}

export function ScriptPicker(props: PickerProps) {
  const { snapshot, disabled, library, libraryError, onSelect, onSaved, guest } = props;
  const current = snapshot.script;
  const preset = current && scriptById(current.id);
  const { preferences, saving, error, save, retry } = useScriptPreferences(!guest);
  const [page, setPage] = useState<'all' | 'manage' | 'info'>();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<typeof filters[number]['id']>('all');
  const [quickOpen, setQuickOpen] = useState(false);
  const quickId = useId();
  const options = scriptOptions(props);
  const byId = new Map(options.map(option => [option.id, option]));
  const selected = currentOption(snapshot.script, byId);
  const selectedId = selected?.id;
  const pinned = preferences?.pinned ?? BASE_SCRIPTS.map(script => script.id);
  const quick = pinned.flatMap(id => byId.get(id) ?? []);
  const favorites = preferences?.favorites ?? [];
  const otherFavorites = favorites.filter(id => !pinned.includes(id)).flatMap(id => byId.get(id) ?? []);
  const needle = query.trim().toLowerCase();
  const canShowQuick = filter === 'all' && !needle;
  const showQuick = canShowQuick && quickOpen;
  const matches = options.filter(option => (!showQuick || !pinned.includes(option.id))
    && (filter !== 'favorites' || favorites.includes(option.id))
    && (filter !== 'mine' || !option.preset)
    && (option.name.toLowerCase().includes(needle) || option.preset?.originalName?.toLowerCase().includes(needle)));
  const complete = quick.length === pinned.length;
  function updatePins(ids: string[]) {
    if (preferences && complete) save({ ...preferences, pinned: ids });
  }
  function showAll() {
    setQuery('');
    setFilter('all');
    setQuickOpen(false);
    setPage('all');
  }
  function choose({ icon, unavailable, preset, ...script }: Option) {
    if (script.id === selectedId) return setPage('info');
    if (unavailable) return notify(unavailable, 'info');
    setPage(undefined);
    onSelect(script);
  }
  const manageButton = !guest && <button type="button" className="text-button setup-tool" onClick={() => setPage('manage')}>管理常用</button>;
  const loadStatus = <>
    {!guest && !library && !libraryError && <p className="muted">正在读取剧本库…</p>}
    {error && <p className="muted" role="status">{error}<button type="button" className="text-button" onClick={retry}>重试</button></p>}
    {libraryError && <p className="muted">剧本库读取失败：{libraryError}</p>}
  </>;
  return <>
    <section className="game-section pick-quick">
      <button type="button" className={current ? 'pick-current' : 'pick-current pick-current--empty'}
        aria-label="选择剧本" aria-haspopup="dialog" aria-description={current?.name} title={current?.name} onClick={showAll}>
        {current ? <>
          <img src={preset?.icon ?? CUSTOM_SCRIPT_ICON} alt="" />
          <span><strong>{current.name}</strong>
            <small>{!preset && '自定义 · '}{playerRange(current.minPlayers, current.maxPlayers)}</small>
          </span>
        </> : <><BookOpen size={20} /><span>选择剧本</span></>}
        <ChevronRight size={17} aria-hidden="true" />
      </button>
      <RoomScriptTools snapshot={snapshot} guest={guest} disabled={disabled} onSelect={onSelect} onSaved={onSaved} />
      {selected?.preset?.editionNote && <p className="muted">{selected.preset.editionNote}</p>}
      {snapshot.script && (snapshot.seats.length < snapshot.script.minPlayers || snapshot.seats.length > snapshot.script.maxPlayers) &&
        <p className="muted" role="status">本剧本适合 {snapshot.script.minPlayers}–{snapshot.script.maxPlayers} 人，请调整座位人数。</p>}
    </section>
    {page === 'info' && <Modal title="本局剧本" onClose={() => setPage('all')}>
      <ScriptInfo snapshot={snapshot} selection={null} choose={() => {}} />
    </Modal>}
    {(page === 'all' || page === 'manage') && <Modal title={page === 'manage' ? '管理常用' : '选择剧本'} onClose={() => setPage(undefined)}>
      <div className={page === 'manage' ? 'pick-dialog' : 'pick-dialog pick-browse'}>
        {page === 'manage' ? <>
          {loadStatus}
          <div className="section-heading">
            <h3>拖动排序 · {pinned.length} / 6</h3>
            <button type="button" className="text-button" onClick={() => setPage('all')}>返回选择</button>
          </div>
          {preferences ? <>
            <ScriptOrder scripts={quick} saving={saving || !complete} reorder={updatePins}
              remove={id => updatePins(pinned.filter(item => item !== id))} />
            {!complete && library && <p className="muted">剧本库已更新，请重新打开设置。</p>}
            <p className="muted">{pinned.length === 6 ? '常用已满，移出后可从收藏添加。'
              : otherFavorites.length ? '从收藏添加' : '收藏更多剧本后，可以添加到常用。'}</p>
            {otherFavorites.map(option => <div className="pick-line" key={option.id}>
              <img src={option.icon} alt="" /><span>{option.name}</span>
              <button type="button" className="icon-button" aria-label={'加入常用' + option.name}
                disabled={saving || !complete || pinned.length >= 6} onClick={() => updatePins([...pinned, option.id])}><Plus size={18} /></button>
            </div>)}
          </> : !error && <p className="muted">正在读取常用剧本…</p>}
        </> : <>
          <div className="pick-search">
            <label className="field"><input type="search" placeholder="搜索剧本名" aria-label="搜索剧本名"
              value={query} onChange={event => { setQuery(event.target.value); setQuickOpen(false); }} /></label>
            {canShowQuick && <button type="button" className="text-button pick-toggle" aria-expanded={showQuick}
              aria-controls={quickId} onClick={() => setQuickOpen(open => !open)}>
              常用<ChevronDown size={16} aria-hidden="true" />
            </button>}
          </div>
          {(!guest || (current && !selected)) && <div className="pick-filters">
            {!guest && filters.map(item => <button key={item.id} type="button" className="pick-filter"
              aria-pressed={filter === item.id} disabled={item.id === 'favorites' && !preferences}
              onClick={() => { setFilter(item.id); setQuickOpen(false); }}>{item.label}</button>)}
            {current && <button type="button" className="text-button pick-info" aria-label="查看本局剧本详情" onClick={() => setPage('info')}>
              <BookOpen size={15} />本局详情
            </button>}
          </div>}
          <div className="pick-results" key={`${filter}-${showQuick}-${needle}`}>
            {loadStatus}
            <div id={quickId} className="pick-shortcuts" hidden={!showQuick}>
              {!guest && <div className="section-heading"><h3>常用剧本</h3>{manageButton}</div>}
              {!!quick.length && <div className="script-choices" role="group" aria-label="常用剧本">
                {quick.map(option => <button key={option.id} type="button" title={option.preset?.editionNote ? `${option.name} · ${option.preset.editionNote}` : option.name}
                  className={option.id === selectedId ? 'script-choice is-selected' : 'script-choice'}
                  aria-pressed={option.id === selectedId} aria-disabled={option.id !== selectedId && option.unavailable ? true : undefined}
                  disabled={disabled && option.id !== selectedId} onClick={() => choose(option)}>
                  <img src={option.icon} alt="" /><strong>{option.name}</strong>
                </button>)}
              </div>}
              {!quick.length && <p className="muted">可从「管理常用」添加收藏的剧本。</p>}
            </div>
            {filter === 'mine' && !needle && library?.length === 0
              ? <p className="muted">剧本库暂无剧本，可在剧本工坊新建或按 id 导入。</p>
              : !matches.length && (filter !== 'mine' || library) && <p className="muted">暂无匹配的剧本</p>}
            <div className="pick-grid">
              {matches.map(option => {
                const active = option.id === selectedId;
                const range = option.unavailable ? '暂不可用' : playerRange(option.minPlayers, option.maxPlayers);
                return <div key={option.id} className={active ? 'pick-card is-current' : 'pick-card'}>
                  <button className="pick-card__main" type="button" title={option.name}
                    aria-label={(active ? '当前剧本' : '选用') + option.name} aria-description={option.unavailable || range}
                    aria-disabled={!active && option.unavailable ? true : undefined} disabled={disabled && !active}
                    onClick={() => choose(option)}>
                    <img src={option.icon} alt="" />
                    <span><strong>{option.name}</strong>
                      <small>{active && <Check size={14} aria-hidden="true" />}{range}</small>
                    </span>
                    {option.preset?.editionNote && <small className="pick-card__note">{option.preset.editionNote}</small>}
                  </button>
                  {!guest && <ScriptFavoriteButton script={option} preferences={preferences} saving={saving} save={save} />}
                </div>;
              })}
            </div>
          </div>
        </>}
      </div>
    </Modal>}
  </>;
}
