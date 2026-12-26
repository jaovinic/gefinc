import { Component, ElementRef, OnDestroy, computed, effect, inject, input, viewChild } from '@angular/core';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';
import type { DashboardHistoryPoint } from '@gefinc/core-models';
import { formatBRL, monthLabelBR } from '@gefinc/utils';
import { ThemeService } from '../theme/theme.service';

// Registro no mesmo módulo do componente por causa de "sideEffects": false em packages/ui-shared/package.json.
Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
);

/** Valores abreviados do eixo no celular ("R$ 10 mil"); fica aqui, no pedaço carregado sob demanda, e não em utils. */
const AXIS_BRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
});

/** Gráfico de evolução histórica: barras agrupadas de Receitas × Despesas e linha de Resultado líquido. */
@Component({
  selector: 'gef-history-chart',
  host: { class: 'block' },
  template: `
    <div class="relative w-full" [class]="compact() ? 'h-48' : 'h-64'">
      <canvas #canvas role="img" [attr.aria-label]="summary()"></canvas>
    </div>
  `,
})
export class HistoryChart implements OnDestroy {
  readonly points = input.required<DashboardHistoryPoint[]>();
  readonly compact = input(false);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private chart: Chart<'bar' | 'line'> | null = null;
  private readonly theme = inject(ThemeService);

  protected readonly summary = computed(() => {
    const pts = this.points();
    if (pts.length === 0) {
      return 'Evolução histórica de receitas, despesas e resultado';
    }
    const last = pts[pts.length - 1];
    return `Evolução histórica de ${pts.length} meses: em ${monthLabelBR(last.month)}, receitas ${formatBRL(last.income)}, despesas ${formatBRL(last.expense)} e resultado ${formatBRL(last.net)}`;
  });

  constructor() {
    effect(() => {
      const pts = this.points();
      this.theme.resolved();
      const primary = this.token('--color-gefinc-primary', '#10b981');
      const danger = this.token('--color-gefinc-danger', '#ef4444');
      const warning = this.token('--color-gefinc-warning', '#f59e0b');
      const muted = this.token('--color-gefinc-muted', '#94a3b8');
      const border = this.token('--color-gefinc-border', '#334155');
      const labels = pts.map((p) => monthLabelBR(p.month));
      const compact = this.compact();

      const data = {
        labels,
        datasets: [
          {
            type: 'bar' as const,
            label: 'Receitas',
            data: pts.map((p) => Number(p.income)),
            backgroundColor: this.withAlpha(primary, 0.75),
            borderRadius: 4,
            order: 2,
          },
          {
            type: 'bar' as const,
            label: 'Despesas',
            data: pts.map((p) => Number(p.expense)),
            backgroundColor: this.withAlpha(danger, 0.75),
            borderRadius: 4,
            order: 2,
          },
          {
            type: 'line' as const,
            label: 'Resultado',
            data: pts.map((p) => Number(p.net)),
            borderColor: warning,
            backgroundColor: warning,
            borderWidth: 2,
            tension: 0.25,
            pointRadius: 3,
            order: 1,
          },
        ],
      };

      const options = {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'bottom' as const,
            labels: { color: muted, boxWidth: 12, padding: 12 },
          },
          tooltip: {
            callbacks: {
              label: (ctx: { dataset: { label?: string }; parsed: { y: number | null } }) =>
                `${ctx.dataset.label ?? ''}: ${formatBRL((ctx.parsed.y ?? 0).toFixed(2))}`,
            },
          },
        },
        scales: {
          x: {
            ticks: {
              color: muted,
              maxRotation: 0,
              // No celular os 6 meses cabem em duas linhas ("jul" / "26"); com 12 o gráfico pula rótulos.
              autoSkip: !compact || pts.length > 6,
              maxTicksLimit: compact ? 6 : 12,
              ...(compact && {
                callback: (value: string | number) => {
                  const [month, year] = labels[Number(value)].split('/');
                  return [month, year.slice(-2)];
                },
              }),
            },
            grid: { display: false },
          },
          y: {
            ticks: {
              color: muted,
              callback: (value: string | number) =>
                compact ? AXIS_BRL.format(Number(value)) : formatBRL(Number(value).toFixed(2)),
            },
            grid: { color: border },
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
        type: 'bar',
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
