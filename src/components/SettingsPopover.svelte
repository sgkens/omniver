<script lang="ts">
  import { Moon, Sun } from 'lucide-svelte';
  import { untrack } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { fly } from 'svelte/transition';
  import { ACCENT_PRESETS, isDarkTheme, THEME_PRESETS } from '../lib/theme';
  import type { AccentColor, AppSettings, StorageBackendInfo, ThemeMode } from '../lib/types';

  interface Props {
    settings: AppSettings;
    storageBackend: StorageBackendInfo;
    writeToken: string;
    onToggleTheme: () => void;
    onSelectAccent: (color: AccentColor) => void;
    onUpdateSettings: (next: AppSettings) => void;
    onSaveWriteToken: (token: string) => void;
    onUpdateSchedule?: (hours: number) => void;
    onTestWebhook?: (webhookUrl: string) => void;
    onNavigate: (target: 'stats' | 'docs') => void;
  }

  let {
    settings,
    storageBackend,
    writeToken,
    onToggleTheme,
    onSelectAccent,
    onUpdateSettings,
    onSaveWriteToken,
    onUpdateSchedule,
    onTestWebhook,
    onNavigate,
  }: Props = $props();

  let tokenDraft = $state(untrack(() => writeToken));
  let webhookDraft = $state(untrack(() => settings.webhookUrl ?? ''));
  let scheduleDraft = $state(untrack(() => String(settings.autoSyncIntervalHours ?? 0)));
</script>

<div
  transition:fly={{ y: -6, duration: 150, easing: cubicOut }}
  class="absolute top-11 right-0 z-50 w-[calc(100vw-1.5rem)] max-w-72 rounded-lg border border-slate-200 bg-white p-3.5 shadow-xl sm:w-72 dark:border-slate-800 dark:bg-slate-900"
  role="dialog"
  aria-label="Appearance and workspace preferences"
>
  <div class="flex items-center justify-between border-b border-slate-100 pb-2.5 dark:border-slate-800">
    <span class="text-xs font-semibold text-slate-900 dark:text-slate-100">Appearance & Sync</span>
    <button
      type="button"
      onclick={onToggleTheme}
      class="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer"
    >
      {#if isDarkTheme(settings.theme)}
        <Moon class="h-3.5 w-3.5" /> Dark
      {:else}
        <Sun class="h-3.5 w-3.5" /> Light
      {/if}
    </button>
  </div>

  <div class="mt-3 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
    <label for="pkgpulse-theme-select">Theme</label>
    <select
      id="pkgpulse-theme-select"
      value={settings.theme}
      onchange={(e) =>
        onUpdateSettings({
          ...settings,
          theme: (e.currentTarget as HTMLSelectElement).value as ThemeMode,
        })}
      class="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
    >
      {#each THEME_PRESETS as preset (preset.id)}
        <option value={preset.id}>{preset.label}</option>
      {/each}
    </select>
  </div>

  <div class="mt-3 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
    <span>Accent Color</span>
    <div class="flex items-center gap-1.5" role="group" aria-label="Accent color">
      {#each ACCENT_PRESETS as preset}
        {@const activeAccent = (settings.accentColor ?? 'blue') === preset.id}
        <button
          type="button"
          onclick={() => onSelectAccent(preset.id)}
          title={preset.label}
          aria-label="Accent color {preset.label}"
          aria-pressed={activeAccent}
          class="h-4 w-4 rounded-full transition-transform cursor-pointer {activeAccent
            ? 'scale-110 ring-2 ring-slate-400 ring-offset-1 ring-offset-white dark:ring-slate-500 dark:ring-offset-slate-900'
            : 'opacity-75 hover:scale-105 hover:opacity-100'}"
          style="background-color: {preset.c600}"
        ></button>
      {/each}
    </div>
  </div>

  <div class="mt-3 space-y-2 border-t border-slate-100 pt-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
    <label class="flex items-center justify-between cursor-pointer">
      <span>Auto-sync stale packages</span>
      <input
        type="checkbox"
        checked={settings.autoSyncOnline}
        onchange={() => {
          const nextEnabled = !settings.autoSyncOnline;
          const hrs = settings.autoSyncIntervalHours && settings.autoSyncIntervalHours > 0 ? settings.autoSyncIntervalHours : 12;
          onUpdateSettings({ ...settings, autoSyncOnline: nextEnabled, autoSyncIntervalHours: hrs });
          if (storageBackend.mode === 'server') {
            onUpdateSchedule?.(nextEnabled ? hrs : 0);
          }
        }}
        class="h-3.5 w-3.5 accent-[var(--accent-600)]"
      />
    </label>

    <div class="flex items-center justify-between">
      <label for="pkgpulse-autosync-interval" class="text-[11px] text-slate-500 dark:text-slate-400">Sync interval</label>
      <select
        id="pkgpulse-autosync-interval"
        disabled={!settings.autoSyncOnline}
        value={String(settings.autoSyncIntervalHours && settings.autoSyncIntervalHours > 0 ? settings.autoSyncIntervalHours : 12)}
        onchange={(e) => {
          const hrs = Number((e.currentTarget as HTMLSelectElement).value) || 12;
          scheduleDraft = String(hrs);
          onUpdateSettings({ ...settings, autoSyncIntervalHours: hrs });
          if (storageBackend.mode === 'server' && settings.autoSyncOnline) {
            onUpdateSchedule?.(hrs);
          }
        }}
        class="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
      >
        <option value="1">Every 1h</option>
        <option value="6">Every 6h</option>
        <option value="12">Every 12h</option>
        <option value="24">Every 24h</option>
        <option value="48">Every 48h</option>
        <option value="168">Every 7d</option>
      </select>
    </div>
  </div>

  {#if storageBackend.mode === 'server'}
    <div class="mt-3 space-y-2.5 border-t border-slate-100 pt-2.5 dark:border-slate-800">
      <div class="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
        <label for="pkgpulse-cron-hours">Server Cron</label>
        <select
          id="pkgpulse-cron-hours"
          bind:value={scheduleDraft}
          onchange={() => {
            const hrs = Number(scheduleDraft) || 0;
            onUpdateSettings({ ...settings, autoSyncIntervalHours: hrs });
            onUpdateSchedule?.(hrs);
          }}
          class="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <option value="0">Off</option>
          <option value="6">Every 6h</option>
          <option value="12">Every 12h</option>
          <option value="24">Every 24h</option>
        </select>
      </div>

      <div>
        <div class="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-400">
          <label for="pkgpulse-webhook-url">Alert Webhook (Slack/Discord)</label>
          <input
            type="checkbox"
            checked={Boolean(settings.alertsEnabled)}
            onchange={() => onUpdateSettings({ ...settings, alertsEnabled: !settings.alertsEnabled })}
            aria-label="Enable webhook alerts"
            class="h-3.5 w-3.5 accent-[var(--accent-600)]"
          />
        </div>
        <div class="mt-1 flex items-center gap-1.5">
          <input
            id="pkgpulse-webhook-url"
            type="url"
            bind:value={webhookDraft}
            placeholder="https://hooks.slack.com/..."
            class="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-800 focus:border-[var(--accent-600)] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
          <button
            type="button"
            onclick={() => {
              onUpdateSettings({ ...settings, webhookUrl: webhookDraft.trim(), alertsEnabled: true });
              onTestWebhook?.(webhookDraft.trim());
            }}
            class="rounded border border-slate-200 bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer shrink-0"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if storageBackend.writeProtected}
    <div class="mt-3 border-t border-slate-100 pt-2.5 dark:border-slate-800">
      <label class="block text-[11px] font-medium text-slate-600 dark:text-slate-400" for="pkgpulse-write-token">
        Server Write Token
      </label>
      <div class="mt-1 flex items-center gap-1.5">
        <input
          id="pkgpulse-write-token"
          type="password"
          bind:value={tokenDraft}
          placeholder="Bearer token"
          class="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800 focus:border-[var(--accent-600)] focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        />
        <button
          type="button"
          onclick={() => onSaveWriteToken(tokenDraft)}
          class="rounded border border-slate-200 bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
        >
          Save
        </button>
      </div>
    </div>
  {/if}

  <div class="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
    <button
      type="button"
      onclick={() => onNavigate('stats')}
      class="text-[11px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
    >
      App Stats
    </button>
    <button
      type="button"
      onclick={() => onNavigate('docs')}
      class="text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:underline dark:text-slate-300 dark:hover:text-white cursor-pointer"
    >
      Docs & GitLab Pages
    </button>
  </div>
</div>
