import { createRoot } from 'react-dom/client';
import '@/src/ui/fonts.css';
import '@/src/ui/styles.css';
import { PopupApp } from '@/src/ui/popup/PopupApp';

createRoot(document.getElementById('root')!).render(<PopupApp />);
