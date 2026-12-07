<script lang="ts">
  import { Download } from 'lucide-svelte';
  import { onMount } from 'svelte';

  interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  }

  interface Props {
    compact?: boolean;
  }

  let { compact = false }: Props = $props();

  let deferredPrompt = $state<BeforeInstallPromptEvent | null>(null);
  let isInstalled = $state(false);
  let isIOS = $state(false);
  let showIOSGuide = $state(false);

  onMount(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    isInstalled = isStandalone;

    const ua = window.navigator.userAgent.toLowerCase();
    isIOS = /iphone|ipad|ipod/.test(ua);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      deferredPrompt = e as BeforeInstallPromptEvent;
    };

    const onAppInstalled = () => {
      isInstalled = true;
      deferredPrompt = null;
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  });

  async function handleInstall() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      isInstalled = true;
      deferredPrompt = null;
    }
  }
</script>

{#if !isInstalled}
  {#if deferredPrompt}
    <button
      type="button"
      onclick={handleInstall}
      title="Install Offline App"
      aria-label="Install Offline App"
      class="flex w-full items-center justify-center gap-2 rounded-md border border-blue-200 bg-blue-50 {compact
        ? 'h-9 px-0'
        : 'px-3 py-2'} text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60 cursor-pointer"
    >
      <Download class="h-3.5 w-3.5 shrink-0" />
      {#if !compact}
        <span>Install Offline App</span>
      {/if}
    </button>
  {:else if isIOS}
    <button
      type="button"
      onclick={() => (showIOSGuide = true)}
      title="Install on iOS"
      aria-label="Install on iOS"
      class="flex w-full items-center justify-center gap-2 rounded-md border border-slate-200 {compact
        ? 'h-9 px-0'
        : 'px-3 py-2'} text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
    >
      <Download class="h-3.5 w-3.5 shrink-0" />
      {#if !compact}
        <span>Install on iOS</span>
      {/if}
    </button>

    {#if showIOSGuide}
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
        <div class="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
          <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Install on iPhone / iPad</h3>
          <p class="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            1. Tap the <strong>Share</strong> icon in Safari.<br />
            2. Scroll down and select <strong>Add to Home Screen</strong>.
          </p>
          <button
            type="button"
            onclick={() => (showIOSGuide = false)}
            class="mt-4 w-full rounded-md bg-slate-100 py-2 text-xs font-medium text-slate-800 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    {/if}
  {/if}
{/if}
