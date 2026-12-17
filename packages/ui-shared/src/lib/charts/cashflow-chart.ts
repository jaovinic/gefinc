import { Component, ElementRef, OnDestroy, computed, effect, inject, input, viewChild } from '@angular/core';
import {
  CategoryScale,
  Chart,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';
import { formatBRL } from '@gefinc/utils';
import { ThemeService } from '../theme/theme.service';

// Registro no mesmo módulo do componente por causa de "sideEffects": false em packages/ui-shared/package.json.
Chart.register(LineController, LineElement, PointElement, CategoryScale, LinearScale, Filler, Tooltip);

export interface CashflowChartPoint {
  label: string;
  value: number;
}

/** Gráfico de linha/área para saldo projetado acumulado (mensal ou diário), com destaque visual abaixo de zero. */
@Component({
  selector: 'gef-cashflow-chart',
  host: { class: 'block' },
  template: `
    <div class="relative w-full" [class]="compact() ? 'h-44' : 'h-64'">
      <canvas #canvas role="img" [attr.aria-label]="summary()"></canvas>
    </div>
  `,
})
export class CashflowChart implements OnDestroy {
  readonly points = input.required<CashflowChartPoint[]>();
  readonly comparisonPoints = input<CashflowChartPoint[] | null>(null);
  readonly baselineLabel = input('Saldo projetado');
  readonly comparisonLabel = input('Com a compra');
  readonly ariaLabel = input('Evolução do saldo projetado');
  readonly compact = input(false);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private chart: Chart<'line'> | null = null;
  private readonly theme = inject(ThemeService);

  protected readonly summary = computed(() => {
    const pts = this.points();
    const cmp = this.comparisonPoints();
    if (pts.length === 0) {
      return this.ariaLabel();
    }
    const min = pts.reduce((a, b) => (b.value < a.value ? b : a), pts[0]);
    const last = pts[pts.length - 1];
    const base = `${this.ariaLabel()}: menor saldo ${formatBRL(min.value.toFixed(2))} em ${min.label}; saldo final ${formatBRL(last.value.toFixed(2))}`;
    if (cmp && cmp.length > 0) {
      const cmpMin = cmp.reduce((a, b) => (b.value < a.value ? b : a), cmp[0]);
      const cmpLast = cmp[cmp.length - 1];
      return `${base}. ${this.comparisonLabel()}: menor saldo ${formatBRL(cmpMin.value.toFixed(2))} em ${cmpMin.label}; saldo final ${formatBRL(cmpLast.value.toFixed(2))}`;
    }
    return base;
  });

  constructor() {
    effect(() => {
      const pts = this.points();
      const cmp = this.comparisonPoints();
      const baseLabel = this.baselineLabel();
      const cmpLabel = this.comparisonLabel();
      this.theme.resolved(); // relê os tokens de cor ao trocar o tema claro/escuro
      const primary = this.token('--color-gefinc-primary', '#10b981');
      const danger = this.token('--color-gefinc-danger', '#ef4444');
      const warning = this.token('--color-gefinc-warning', '#f59e0b');
      const muted = this.token('--color-gefinc-muted', '#94a3b8');
      const border = this.token('--color-gefinc-border', '#334155');
      const values = pts.map((p) => p.value);
      const labels = pts.map((p) => p.label);
      const hasComparison = !!cmp && cmp.length > 0;

      const datasets = hasComparison
        ? [
            {
              label: baseLabel,
              data: values,
              borderColor: muted,
              borderWidth: 2,
              borderDash: [6, 4],
              tension: 0.25,
              fill: false as const,
              pointRadius: pts.length > 16 ? 2 : 3,
              pointHoverRadius: 5,
              pointBackgroundColor: muted,
              pointBorderColor: muted,
            },
            {
              label: cmpLabel,
              data: cmp.map((p) => p.value),
              borderColor: primary,
              borderWidth: 2.5,
              tension: 0.25,
              fill: {
                target: 'origin' as const,
                above: this.withAlpha(primary, 0.14),
                below: this.withAlpha(danger, 0.24),
              },
              pointRadius: cmp.map((p) => (p.value < 0 ? 4 : cmp.length > 16 ? 2 : 3)),
              pointHoverRadius: 5,
              pointBackgroundColor: cmp.map((p) => (p.value < 0 ? danger : warning)),
              pointBorderColor: cmp.map((p) => (p.value < 0 ? danger : warning)),
              segment: {
                borderColor: (ctx: { p0: { parsed: { y: number | null } }; p1: { parsed: { y: number | null } } }) =>
                  (ctx.p0.parsed.y ?? 0) < 0 || (ctx.p1.parsed.y ?? 0) < 0 ? danger : primary,
              },
            },
          ]
        : [
            {
              label: baseLabel,
              data: values,
              borderColor: primary,
              borderWidth: 2,
              tension: 0.25,
              fill: {
                target: 'origin' as const,
                above: this.withAlpha(primary, 0.16),
                below: this.withAlpha(danger, 0.22),
              },
              pointRadius: values.map((v) => (v < 0 ? 4 : pts.length > 16 ? 2 : 3)),
              pointHoverRadius: 5,
              pointBackgroundColor: values.map((v) => (v < 0 ? danger : primary)),
              pointBorderColor: values.map((v) => (v < 0 ? danger : primary)),
              segment: {
                borderColor: (ctx: { p0: { parsed: { y: number | null } }; p1: { parsed: { y: number | null } } }) =>
                  (ctx.p0.parsed.y ?? 0) < 0 || (ctx.p1.parsed.y ?? 0) < 0 ? danger : primary,
              },
            },
          ];

      const data = { labels, datasets };

      const options = {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx: { dataset?: { label?: string }; parsed: { y: number | null } }) =>
                `${ctx.dataset?.label ?? baseLabel}: ${formatBRL((ctx.parsed.y ?? 0).toFixed(2))}`,
            },
          },
        },
        scales: {
          x: {
            ticks: { color: muted, maxRotation: 0, autoSkip: true, maxTicksLimit: this.compact() ? 6 : 12 },
            grid: { display: false },
          },
          y: {
            ticks: {
              color: muted,
              callback: (value: string | number) => formatBRL(Number(value).toFixed(2)),
            },
            grid: {
              color: (ctx: { tick?: { value?: number } }) => (ctx.tick?.value === 0 ? danger : border),
              lineWidth: (ctx: { tick?: { value?: number } }) => (ctx.tick?.value === 0 ? 1.5 : 1),
            },
          },
        },
      };

      if (this.chart) {
        this.chart.data = data;
        this.chart.options = options;
        this.chart.update();
        return;
      }
      this.chart = new Chart(this.canvas().nativeElement, {
        type: 'line',
        data,
        options,
      });
    });
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
    this.chart = null;
  }

  private token(name: string, fallback: string): string {
    const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  }

  private withAlpha(color: string, alpha: number): string {
    const hex = color.match(/^#([0-9a-f]{6})$/i);
    if (!hex) {
      return color;
    }
    const n = parseInt(hex[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
}
