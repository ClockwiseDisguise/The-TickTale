import { useReducedMotion } from '../../shared/motionPreference';
import { useLive2DMode, useLive2DModel } from './preferences';
import { live2dActive } from './visibility';
import { Live2DMascot } from './Live2DMascot';

export function MascotLayer({ inGame }: { inGame: boolean }) {
  const mode = useLive2DMode();
  const model = useLive2DModel();
  const reducedMotion = useReducedMotion();
  if (reducedMotion || !live2dActive(mode, inGame)) return null;
  return <Live2DMascot key={model} modelId={model} />;
}