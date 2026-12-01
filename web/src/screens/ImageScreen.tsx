import { useEffect, useRef } from 'react';
import ImageBoard from '../components/image/ImageBoard';
import ImageGallery from '../components/image/ImageGallery';
import ImageGenerate from '../components/image/ImageGenerate';
import ImageSingle from '../components/image/ImageSingle';
import ImageReference from '../components/image/ImageReference';
import ImageLab from '../components/image/ImageLab';
import ImageLora from '../components/image/ImageLora';
import ImageLibrary from '../components/image/ImageLibrary';
import ImageQueue from '../components/image/ImageQueue';
import ImageTools from '../components/image/ImageTools';
import ImageInfoViewer from '../components/image/ImageInfoViewer';
import PresetExplorer from '../components/image/PresetExplorer';
import ModelsScreen from '../components/image/ModelsScreen';
import { t } from '../i18n';
import type { DeployCodeTarget } from '../imageTypes';
import type { ImageView } from '../types';
import { imageFlow } from '../lib/imageNavigation';
import { clearReferenceGalleryRequest, sendReferenceHandoff } from '../lib/referenceHandoff';

// Image module screens (decision 0018). Views not ported yet say what is coming.
export default function ImageScreen({
  active = true,
  focused = false,
  toggleFocus,
  editDeployCode,
  expressionRequest,
  workId,
  view,
  openView,
  openImage,
  openItem,
  openSettings,
  characterId,
  outfitId,
}: {
  active?: boolean;
  focused?: boolean;
  toggleFocus?: () => void;
  editDeployCode?: (workId: string, target: DeployCodeTarget) => void;
  expressionRequest?: { id: string };
  workId: string;
  view: ImageView;
  openView: (view: ImageView) => void;
  openImage: (view: ImageView, characterId?: string, outfitId?: string) => void;
  openItem: (path: string) => void;
  openSettings?: (section?: 'image' | 'install') => void;
  characterId?: string;
  outfitId?: string;
}) {
  const galleryActivation = useRef<symbol | null>(null);
  useEffect(() => {
    if (!active || view !== 'gallery') return;
    const activation = Symbol();
    galleryActivation.current = activation;
    return () => {
      // A development StrictMode remount keeps the gallery request active.
      queueMicrotask(() => {
        if (galleryActivation.current === activation) clearReferenceGalleryRequest(workId);
      });
    };
  }, [active, view, workId]);

  const content = () => {
  if (view === 'single') return <ImageSingle workId={workId} openView={openView} openSettings={openSettings} active={active} />;
  if (view === 'reference') return <ImageReference workId={workId} openView={openView} openSettings={openSettings} active={active} />;
  if (view === 'library') return <ImageLibrary workId={workId} expressionRequest={expressionRequest} />;
  if (view === 'models') return <ModelsScreen openSettings={openSettings} />;
  if (view === 'presets') return <PresetExplorer workId={workId} openGenerate={() => openView('generate')} openSingle={() => openView('single')} />;
  if (view === 'board') return <ImageBoard workId={workId} openGenerate={() => openImage('generate')} openGallery={(c, o) => openImage('gallery', c, o)} />;
  if (view === 'generate') return <ImageGenerate workId={workId} characterId={characterId} outfitId={outfitId} openQueue={() => openView('queue')} openItem={openItem} openSettings={openSettings} />;
  if (view === 'queue') return <ImageQueue />;
  if (view === 'gallery') return <ImageGallery workId={workId} editDeployCode={editDeployCode} characterId={characterId} outfitId={outfitId} openLab={() => openView('lab')} openTools={() => openView('tools')} openReference={path => {
    sendReferenceHandoff(workId, path);
    openImage('reference');
  }} />;
  if (view === 'lab') return <ImageLab workId={workId} active={active} />;
  if (view === 'tools') return <ImageTools active={active} openLab={() => openView('lab')} openSettings={openSettings} />;
  if (view === 'info') return <ImageInfoViewer active={active} />;
  if (view === 'lora') return <ImageLora workId={workId} initialCharacterId={characterId} initialOutfitId={outfitId} openLab={() => openView('lab')} />;
  return (
    <div className="pad col" style={{ maxWidth: 720 }}>
      <h3>{t(`image_menu.${view}`)}</h3>
      <p className="faint">{t(`image_menu.${view}_about`)}</p>
      <p className="faint">{t('image_menu.coming')}</p>
    </div>
  );
  };
  const canFocus = view === 'single' || view === 'reference' || view === 'generate';
  return <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
    <nav className={`row image-flow${canFocus && focused ? ' image-flow-focused' : ''}`} aria-label={t('flow.navigation')}>
      {characterId && <strong>{characterId}{outfitId ? ` · ${outfitId}` : ''}</strong>}
      {imageFlow.map((step) => <button key={step} type="button" className={view === step ? 'selected' : 'ghost'} aria-current={view === step ? 'page' : undefined} onClick={() => step === 'reference' ? openImage(step) : openView(step)}>{t(`image_menu.${step}`)}</button>)}
      {canFocus && toggleFocus && <button type="button" className="ghost image-focus-toggle" aria-pressed={focused} onClick={toggleFocus}>{t('gen.focus')}</button>}
    </nav>
    <div className={`image-screen-content${canFocus ? ' generation-viewport' : ''}`}>{content()}</div>
  </div>;
}
