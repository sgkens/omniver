<script lang="ts">
  interface Props {
    size?: number;
  }

  let { size = 26 }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 32 32"
  fill="none"
  xmlns="http://www.w3.org/2000/svg"
  aria-hidden="true"
  class="shrink-0"
>
  <rect
    x="2"
    y="2"
    width="28"
    height="28"
    rx="7"
    class="fill-slate-900 dark:fill-slate-800"
  />
  <path
    d="M16 6.5L24.5 11.2V20.8L16 25.5L7.5 20.8V11.2L16 6.5Z"
    stroke="rgba(148, 163, 184, 0.35)"
    stroke-width="1.4"
    stroke-linejoin="round"
  />
  <path
    d="M8.5 17.5H12L14.3 12.2L17.4 20.4L19.8 15.2H23.5"
    stroke="var(--accent-500, #3b82f6)"
    stroke-width="2.2"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <circle cx="23.5" cy="15.2" r="1.8" fill="#ffffff" />
</svg>
