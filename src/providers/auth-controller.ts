import { browser, storage, type WxtStorageItem } from '#imports';
import type { ProviderConfig } from '@/src/core/contracts';
import { openSecret, sealSecret, type EncryptedSecret } from '@/src/core/secret-storage';
import { getSettings, saveConnection } from '@/src/core/settings';
import { commitChatGptSignIn, hasChatGptPlanGrant, type ChatGptSignInResult } from './chatgpt-accounts';
import {
  AUTH_TIMEOUT_MS,
  ChatGptCodeExpired,
  ChatGptSignInError,
  completeChatGptSignIn,
  matchesChatGptCallback,
  prepareChatGptSignIn,
  type ChatGptSignInErrorCode,
  type ChatGptSignInRequest,
  type ChatGptSignInOptions,
} from './chatgpt-auth';
import { CHATGPT_PRESET, createProvider } from './index';
import { initialModel } from './model-catalog';
import { OpenRouterSignInError, signInWithOpenRouter } from './openrouter-auth';
import { OPENROUTER_PRESET } from './openrouter-preset';

export type AuthProviderKind = 'chatgpt' | 'openrouter';

export type BackgroundAuthState =
  | { status: 'idle' }
  | { status: 'pending'; provider: AuthProviderKind; startedAt: number }
  | {
      status: 'succeeded';
      provider: AuthProviderKind;
      updatedAt: number;
      isFirstSignIn?: boolean;
    }
  | {
      status: 'error';
      provider: AuthProviderKind;
      code: ChatGptSignInErrorCode | OpenRouterSignInError['code'] | 'failed';
      updatedAt: number;
    };

export type PopupView = 'status' | 'settings';

const IDLE_AUTH_STATE: BackgroundAuthState = { status: 'idle' };
const CHATGPT_FLOW_KEY = 'chatgptSignIn';
const CHATGPT_EXCHANGE_TIMEOUT_MS = 25_000;

interface ChatGptSignInFlow {
  request: ChatGptSignInRequest;
  tabId: number;
  startedAt: number;
  callback?: string;
  options?: ChatGptSignInOptions;
  retriedCode?: boolean;
}

interface StoredChatGptFlow {
  tabId: number;
  startedAt: number;
  transaction: EncryptedSecret;
}

function isExpired(startedAt: number): boolean {
  return Date.now() - startedAt >= AUTH_TIMEOUT_MS;
}

async function getChatGptFlow(): Promise<ChatGptSignInFlow | undefined> {
  const stored = await browser.storage.session.get(CHATGPT_FLOW_KEY);
  const value = stored[CHATGPT_FLOW_KEY] as StoredChatGptFlow | ChatGptSignInFlow | undefined;
  if (!value || !('transaction' in value)) return value;
  const details = await openSecret<Omit<ChatGptSignInFlow, 'tabId' | 'startedAt'>>(CHATGPT_FLOW_KEY, value.transaction);
  if (details) return { ...details, tabId: value.tabId, startedAt: value.startedAt };
  await browser.storage.session.remove(CHATGPT_FLOW_KEY);
  await browser.tabs.remove(value.tabId).catch(() => {});
}

async function saveChatGptFlow({ tabId, startedAt, ...details }: ChatGptSignInFlow): Promise<void> {
  const transaction = await sealSecret(CHATGPT_FLOW_KEY, details);
  await browser.storage.session.set({ [CHATGPT_FLOW_KEY]: { tabId, startedAt, transaction } });
}

let authStatusStorageItem: WxtStorageItem<BackgroundAuthState, Record<string, unknown>> | null = null;
let popupViewStorageItem: WxtStorageItem<PopupView, Record<string, unknown>> | null = null;

function authStatusItem(): WxtStorageItem<BackgroundAuthState, Record<string, unknown>> {
  authStatusStorageItem ??= storage.defineItem<BackgroundAuthState>('local:authStatus', {
    fallback: IDLE_AUTH_STATE,
    version: 1,
  });
  return authStatusStorageItem;
}

function popupViewItem(): WxtStorageItem<PopupView, Record<string, unknown>> {
  popupViewStorageItem ??= storage.defineItem<PopupView>('local:popupView', {
    fallback: 'status',
    version: 1,
  });
  return popupViewStorageItem;
}

export async function getBackgroundAuthState(): Promise<BackgroundAuthState> {
  return (await authStatusItem().getValue()) ?? IDLE_AUTH_STATE;
}

// Leave pending sign-in to the background controller, which owns the cancellation.
export async function forgetChatGptAuthStatus(): Promise<void> {
  const state = await getBackgroundAuthState();
  if ((state.status === 'succeeded' || state.status === 'error') && state.provider === 'chatgpt') {
    await authStatusItem().removeValue();
  }
}

export function watchBackgroundAuthState(
  listener: (state: BackgroundAuthState) => void,
): () => void {
  return authStatusItem().watch((value) => listener(value ?? IDLE_AUTH_STATE));
}

export async function getPopupView(): Promise<PopupView> {
  const value = await popupViewItem().getValue();
  return value === 'settings' ? 'settings' : 'status';
}

export async function setPopupView(view: PopupView): Promise<void> {
  await popupViewItem().setValue(view);
}

export function isTrustedExtensionSender(sender: { id?: string; url?: string } | undefined): boolean {
  if (!sender?.url) return false;
  try {
    const extBase = browser.runtime.getURL('');
    if (!extBase) return false;
    const extension = new URL(extBase);
    const page = new URL(sender.url);
    return page.protocol === extension.protocol && page.host === extension.host &&
      (!sender.id || sender.id === browser.runtime.id);
  } catch {
    return false;
  }
}

// The background worker can continue sign-in after the authorization tab closes the popup.
export function createBackgroundAuthController() {
  let queue = Promise.resolve();
  let exchange: AbortController | undefined;
  let openRouter: Promise<void> | undefined;

  function serialize(work: () => Promise<void>): Promise<void> {
    const task = queue.then(work);
    queue = task.catch(() => {});
    return task;
  }

  async function clearFlow(flow: ChatGptSignInFlow) {
    exchange?.abort();
    exchange = undefined;
    await browser.storage.session.remove(CHATGPT_FLOW_KEY);
    await browser.tabs.remove(flow.tabId).catch(() => {});
  }

  async function setChatGptError(code: ChatGptSignInErrorCode | 'failed', flow?: ChatGptSignInFlow) {
    await authStatusItem().setValue({ status: 'error', provider: 'chatgpt', code, updatedAt: Date.now() });
    if (flow) await clearFlow(flow);
  }

  async function selectChatGptConfig(result: ChatGptSignInResult, signal: AbortSignal): Promise<ProviderConfig> {
    const candidate: ProviderConfig = {
      id: 'chatgpt',
      apiKey: result.apiKey,
      refreshToken: result.refreshToken,
      expiresAt: result.expiresAt,
      model: CHATGPT_PRESET.defaultModel,
    };
    if (!hasChatGptPlanGrant({ chatGptScopes: result.scopes })) return candidate;
    try {
      const catalog = await createProvider(candidate).listModels(signal);
      if (catalog.length > 0 && !catalog.some(({ id }) => id === candidate.model)) {
        candidate.model = catalog[0]!.id;
      }
    } catch {
      if (!signal.aborted) console.warn('[Studios] Could not load the ChatGPT model catalog after sign-in');
    }
    return candidate;
  }

  function exchangeCode(flow: ChatGptSignInFlow, callback: string) {
    if (exchange) return;
    const controller = new AbortController();
    exchange = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(CHATGPT_EXCHANGE_TIMEOUT_MS)]);
    const fail = (cause: unknown) => serialize(async () => {
      if (exchange !== controller) return;
      if (cause instanceof ChatGptCodeExpired && !flow.retriedCode && !signal.aborted) {
        await clearFlow(flow);
        await startChatGpt({ ...flow.options, retryClientId: cause.clientId }, true);
        return;
      }
      const code = cause instanceof ChatGptSignInError ? cause.code : signal.aborted ? 'interrupted' : 'failed';
      await setChatGptError(code, flow);
    });
    // The callback is already persisted. Close the loopback tab before waiting on OpenAI.
    void browser.tabs.remove(flow.tabId).catch(() => {});
    void (async () => {
      const result = await completeChatGptSignIn(flow.request, callback, signal);
      signal.throwIfAborted();
      const provider = await selectChatGptConfig(result, signal);
      await serialize(async () => {
        if (exchange !== controller) return;
        await commitChatGptSignIn(result, provider);
        await authStatusItem().setValue({
          status: 'succeeded', provider: 'chatgpt', isFirstSignIn: result.isFirstSignIn, updatedAt: Date.now(),
        });
        await clearFlow(flow);
      });
    })().catch(fail).catch(() => console.warn('[Studios] Could not save the ChatGPT sign-in result'));
  }

  async function captureCallback(flow: ChatGptSignInFlow, url: string | undefined) {
    if (flow.callback || !matchesChatGptCallback(url, flow.request.callbackUrl)) return;
    if (isExpired(flow.startedAt)) {
      await setChatGptError('interrupted', flow);
      return;
    }
    await saveChatGptFlow({ ...flow, callback: url });
    exchangeCode(flow, url);
  }

  function recover() {
    return serialize(async () => {
      const status = await getBackgroundAuthState();
      const flow = await getChatGptFlow();
      if (status.status !== 'pending' || status.provider !== 'chatgpt') {
        if (flow) await clearFlow(flow);
        // The OpenRouter window reports only to the worker that opened it. If that worker is gone, nothing
        // ends the sign-in, and the connection form would stay locked.
        if (status.status === 'pending' && !openRouter) {
          await authStatusItem().setValue({
            status: 'error', provider: status.provider, code: 'failed', updatedAt: Date.now(),
          });
        }
        return;
      }
      if (!flow || flow.startedAt !== status.startedAt || isExpired(flow.startedAt)) {
        await setChatGptError('interrupted', flow);
        return;
      }
      if (flow.callback) {
        exchangeCode(flow, flow.callback);
        return;
      }
      const tab = await browser.tabs.get(flow.tabId).catch(() => undefined);
      if (!tab) {
        await setChatGptError('closed', flow);
        return;
      }
      // A callback may already be visible when an event wakes a suspended worker.
      const url = tab.pendingUrl ?? tab.url;
      if (url === 'about:blank') {
        await setChatGptError('interrupted', flow);
        return;
      }
      await captureCallback(flow, url);
    });
  }

  async function startChatGpt(options?: ChatGptSignInOptions, retriedCode?: boolean) {
    const previous = await getChatGptFlow();
    if (previous && !isExpired(previous.startedAt)) return;
    if (previous) await clearFlow(previous);
    let flow: ChatGptSignInFlow | undefined;
    try {
      const { authorizeUrl, request } = await prepareChatGptSignIn(options);
      // Save the tab ID and verifier before exposing the authorization URL to navigation.
      const tab = await browser.tabs.create({ url: 'about:blank', active: false });
      if (tab.id === undefined) throw new ChatGptSignInError('authorization-failed');
      flow = { request, tabId: tab.id, startedAt: Date.now(), options, retriedCode };
      await saveChatGptFlow(flow);
      await authStatusItem().setValue({ status: 'pending', provider: 'chatgpt', startedAt: flow.startedAt });
      await browser.tabs.update(tab.id, { active: true, url: authorizeUrl });
    } catch (cause) {
      await setChatGptError(cause instanceof ChatGptSignInError ? cause.code : 'failed', flow);
    }
  }

  function tabUpdated(tabId: number, url: string | undefined) {
    if (!url?.startsWith('http://127.0.0.1:')) return Promise.resolve();
    return serialize(async () => {
      const flow = await getChatGptFlow();
      if (tabId === flow?.tabId) await captureCallback(flow, url);
    });
  }

  function tabRemoved(tabId: number) {
    return serialize(async () => {
      const flow = await getChatGptFlow();
      if (tabId === flow?.tabId && !flow.callback) await setChatGptError('closed', flow);
    });
  }

  function clear() {
    return serialize(async () => {
      const flow = await getChatGptFlow();
      await authStatusItem().setValue(IDLE_AUTH_STATE);
      if (flow) await clearFlow(flow);
    });
  }

  async function runOpenRouter(): Promise<void> {
    await authStatusItem().setValue({
      status: 'pending',
      provider: 'openrouter',
      startedAt: Date.now(),
    });
    try {
      const { apiKey } = await signInWithOpenRouter();
      const saved = (await getSettings()).connections.openrouter;
      const savedModel = saved?.model.trim() ? saved.model : undefined;
      const next: ProviderConfig = {
        ...saved, id: 'openrouter', apiKey, model: savedModel ?? OPENROUTER_PRESET.defaultModel,
      };
      try {
        const models = await createProvider(next).listModels(AbortSignal.timeout(15_000));
        if (models.length > 0) {
          next.cachedModels = { models, fetchedAt: Date.now() };
          // A saved model stays unless OpenRouter no longer offers it.
          if (!models.some(({ id }) => id === savedModel?.trim())) next.model = initialModel(OPENROUTER_PRESET, models);
        }
      } catch {
        console.warn('[Studios] Could not load the OpenRouter model catalog after sign-in');
      }
      await saveConnection(next, { activate: true });
      await authStatusItem().setValue({
        status: 'succeeded',
        provider: 'openrouter',
        updatedAt: Date.now(),
      });
    } catch (cause) {
      const code = cause instanceof OpenRouterSignInError ? cause.code : 'failed';
      await authStatusItem().setValue({
        status: 'error',
        provider: 'openrouter',
        code,
        updatedAt: Date.now(),
      });
    }
  }

  function start(provider: AuthProviderKind, options?: ChatGptSignInOptions): Promise<void> {
    let openRouterTask: Promise<void> | undefined;
    return serialize(async () => {
      if (openRouter) {
        openRouterTask = openRouter;
        return;
      }
      if (provider === 'chatgpt') {
        await startChatGpt(options);
        return;
      }
      const flow = await getChatGptFlow();
      if (flow && !isExpired(flow.startedAt)) return;
      if (flow) await clearFlow(flow);
      openRouterTask = runOpenRouter().finally(() => { openRouter = undefined; });
      openRouter = openRouterTask;
    }).then(() => openRouterTask);
  }

  return {
    start,
    clear,
    recover,
    tabUpdated,
    tabRemoved,
  };
}

export async function openSettingsPopup(): Promise<boolean> {
  await setPopupView('settings');
  const action = (browser as unknown as { action?: { openPopup?: () => Promise<void> } }).action;
  if (typeof action?.openPopup !== 'function') return false;
  try {
    await action.openPopup();
    return true;
  } catch {
    return false;
  }
}
