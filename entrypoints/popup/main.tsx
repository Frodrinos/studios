import { createRoot } from 'react-dom/client';
import '@/src/ui/fonts.css';
import '@/src/ui/styles.css';
import { loadStoredPopupView, PopupApp } from '@/src/ui/popup/PopupApp';
import { UploadHelperView } from '@/src/ui/popup/UploadHelperView';

const params = new URLSearchParams(window.location.search);

if (params.get('upload') === '1') {
  document.documentElement.dataset.sfPopupMode = 'upload';
  const setId = params.get('setId') ?? '';
  const mode = params.get('mode') === 'folder' ? 'folder' : 'files';
  createRoot(document.getElementById('root')!).render(
    <UploadHelperView setId={setId} initialMode={mode} />,
  );
} else {
  // Rendering before the stored view is known would paint Status first, then jump to Settings.
  void loadStoredPopupView().then((initialView) => {
    createRoot(document.getElementById('root')!).render(<PopupApp initialView={initialView} />);
  });
}
