import { useCopy } from '../../shared/i18n';
import { Flower } from 'lucide-react';
import { LIVE2D_MODELS } from '../live2d/models';
import {
  setLive2DMode,
  setLive2DModel,
  useLive2DMode,
  useLive2DModel,
  type Live2DMode,
} from '../live2d/preferences';

const modes: readonly Live2DMode[] = ['off', 'game', 'global'];

export function MascotSettings() {
  const { look, label } = useCopy();
  const mode = useLive2DMode();
  const model = useLive2DModel();
  return <section className="settings-section mascot-settings" aria-labelledby="settings-mascot-title">
    <div className="settings-inline-row">
      <div className="settings-inline-row__copy">
        <div className="settings-section__heading"><h3 id="settings-mascot-title"><Flower size={16} />{look.mascot}</h3></div>
        <p className="settings-section__note">{look[`${mode}Hint`]}</p>
        <p className="mascot-settings__note">{look.controls}</p>
      </div>
      <div className="mascot-settings__controls">
        <div className="mascot-settings__row">
          <span>{look.visibility}</span>
          <div className="profile-visibility-options" role="radiogroup" aria-label={look.scope}>
            {modes.map(value => <button key={value} type="button" role="radio"
              aria-checked={mode === value} onClick={() => setLive2DMode(value)}>
              {look[value]}
            </button>)}
          </div>
        </div>
        <div className="mascot-settings__row">
          <span>{look.model}</span>
          <div className="profile-visibility-options" role="radiogroup" aria-label={look.modelLabel}>
            {LIVE2D_MODELS.map(option => <button key={option.id} type="button" role="radio"
              aria-checked={model === option.id} onClick={() => setLive2DModel(option.id)}>
              {label(option.label)}
            </button>)}
          </div>
        </div>
      </div>
    </div>
  </section>;
}
