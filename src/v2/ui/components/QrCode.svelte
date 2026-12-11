<script lang="ts">
  import qrcode from 'qrcode-generator';

  interface Props {
    text: string;
    label: string;
  }

  let { text, label }: Props = $props();

  /** Dark squares as one SVG path, drawn in the page's ink colour on a light tile. */
  const drawn = $derived.by(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    }
    return { n, d };
  });
</script>

<figure class="qr">
  <svg viewBox="-2 -2 {drawn.n + 4} {drawn.n + 4}" role="img" aria-label={label} shape-rendering="crispEdges">
    <rect x="-2" y="-2" width={drawn.n + 4} height={drawn.n + 4} fill="#ffffff" />
    <path d={drawn.d} fill="#1c1b19" />
  </svg>
</figure>

<style>
  .qr { margin: 0; width: 100%; max-width: 232px; aspect-ratio: 1; border-radius: 18px; overflow: hidden; background: #ffffff; }
  svg { display: block; width: 100%; height: 100%; }
</style>
