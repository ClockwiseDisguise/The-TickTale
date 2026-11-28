import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import type { Notify } from '../../shared/ui/useToast';
import { AVATAR_SIZE, encodeAvatar } from './avatarImage';

export function AvatarCrop({ file, onClose, onSave, notify }: { file: File; onClose: () => void; onSave: (avatar: string) => Promise<void>; notify: Notify }) {
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLImageElement | null>(null);
  useEffect(() => { const url = URL.createObjectURL(file); const image = new Image(); image.onload = () => { source.current = image; setLoaded(true); }; image.onerror = () => { notify('无法读取这张图片，请选择其他图片', 'error'); onClose(); }; image.src = url; return () => { image.onload = null; image.onerror = null; URL.revokeObjectURL(url); }; }, [file]);
  useEffect(() => { const image = source.current; const context = canvas.current?.getContext('2d'); if (!loaded || !image || !context) return; const size = Math.min(image.naturalWidth, image.naturalHeight) / zoom; const left = (image.naturalWidth - size) * (x + 100) / 200; const top = (image.naturalHeight - size) * (y + 100) / 200; context.clearRect(0, 0, 384, 384); context.drawImage(image, left, top, size, size, 0, 0, 384, 384); }, [loaded, zoom, x, y]);
  async function save() {
    if (!canvas.current || !loaded || saving) return;
    setSaving(true);
    try {
      const output = document.createElement('canvas');
      output.width = AVATAR_SIZE;
      output.height = AVATAR_SIZE;
      output.getContext('2d')!.drawImage(canvas.current, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
      await onSave(encodeAvatar(output));
    } catch (failure) { notify(failure instanceof Error ? failure.message : '头像上传失败，请稍后重试', 'error'); } finally { setSaving(false); }
  }

  return <Modal title="裁剪头像" onClose={onClose} dismissible={!saving} footer={<><button type="button" className="button button--ghost" onClick={onClose} disabled={saving}>取消</button><button type="button" className="button button--primary" onClick={() => void save()} disabled={!loaded || saving}>{saving ? '保存中…' : '确认头像'}</button></>}><p className="muted">调整正方形裁剪范围，头像将以圆形展示。</p><div className="avatar-crop-canvas">{!loaded && <ImagePlus size={30} />}<canvas ref={canvas} width={384} height={384} aria-label="头像裁剪预览" /></div><div className="crop-controls"><Field label="缩放"><input type="range" min="1" max="3" step="0.05" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></Field><Field label="水平位置"><input type="range" min="-100" max="100" value={x} onChange={event => setX(Number(event.target.value))} /></Field><Field label="垂直位置"><input type="range" min="-100" max="100" value={y} onChange={event => setY(Number(event.target.value))} /></Field></div><p className="stats-note">头像会自动压缩后保存到当前账号，兼顾清晰度与加载速度。</p></Modal>;
}