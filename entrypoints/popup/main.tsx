import { createRoot } from 'react-dom/client';
import '@/src/ui/fonts.css';
import '@/src/ui/styles.css';
import { loadStoredPopupView, PopupApp } from '@/src/ui/popup/PopupApp';

// Rendering before the stored view is known would paint Status first, then jump to Settings.
void loadStoredPopupView().then((initialView) => {
  createRoot(document.getElementById('root')!).render(<PopupApp initialView={initialView} />);
});
