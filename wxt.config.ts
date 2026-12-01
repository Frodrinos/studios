import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: '__MSG_extensionName__',
    short_name: 'Studios',
    description: '__MSG_extensionDescription__',
    default_locale: 'en',
    homepage_url: 'https://github.com/Frodrinos/studios',
    minimum_chrome_version: '140', // First Chrome with storage.local.setAccessLevel.
    action: {
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    permissions: ['storage', 'identity'],
    host_permissions: ['https://meet.google.com/*'],
    optional_host_permissions: [
      'https://auth.openai.com/*',
      'https://api.openai.com/*',
      'https://api.anthropic.com/*',
      'https://generativelanguage.googleapis.com/*',
      'https://api.groq.com/*',
      'https://api.deepseek.com/*',
      'https://openrouter.ai/*',
      'https://*/*',
      'http://localhost/*',
      'http://127.0.0.1/*',
      'http://[::1]/*',
    ],
    // The Meet overlay loads its fonts from a shadow root.
    web_accessible_resources: [
      {
        resources: ['fonts/*.woff2'],
        matches: ['https://meet.google.com/*'],
      },
    ],
    commands: {
      'toggle-overlay': {
        suggested_key: { default: 'Alt+H' },
        description: '__MSG_toggleOverlayCommand__',
      },
      'answer-latest': {
        suggested_key: { default: 'Alt+A' },
        description: '__MSG_answerLatestCommand__',
      },
    },
  },
});
