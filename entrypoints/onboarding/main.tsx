import { createRoot } from 'react-dom/client';
import '@/src/ui/fonts.css';
import '@/src/ui/styles.css';
import { OnboardingApp } from '@/src/ui/onboarding/OnboardingApp';

createRoot(document.getElementById('root')!).render(<OnboardingApp />);
