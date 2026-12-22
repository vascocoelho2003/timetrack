import { Component, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../../core/api.service';
import { WorkPlan, WorkPlanTask } from '../../../core/models';

interface Week {
  number: number;
  start: string; // segunda-feira (yyyy-MM-dd)
  end: string; // domingo (yyyy-MM-dd)
  current: boolean;
}

/** Plano de Trabalho: tarefas das equipas, por projeto e por semana do prazo */
@Component({
  selector: 'app-work-plan',
  imports: [RouterLink],
  templateUrl: './work-plan.component.html',
  styleUrl: './work-plan.component.css',
})
export class WorkPlanComponent implements OnInit {
  weeks: Week[] = [];
  projects: WorkPlan['projects'] = [];
  error = false;

  private today = toIsoDate(new Date());
  private cells = new Map<string, WorkPlanTask[]>();

  constructor(private apiService: ApiService) {}

  ngOnInit() {
    this.weeks = buildWeeks(new Date());
    this.apiService
      .getWorkPlan(this.weeks[0].start, this.weeks[this.weeks.length - 1].end)
      .subscribe({
        next: ({ projects, tasks }) => {
          this.projects = projects;
          this.cells.clear();
          for (const task of tasks) {
            const due = task.due_date.slice(0, 10);
            const week = this.weeks.find((w) => due >= w.start && due <= w.end);
            if (!week) continue;
            const key = `${task.project_id}|${week.start}`;
            this.cells.set(key, [...(this.cells.get(key) ?? []), task]);
          }
        },
        error: (error) => {
          console.log('Erro ao carregar o plano de trabalho', error);
          this.error = true;
        },
      });
  }

  tasksFor(projectId: number, week: Week): WorkPlanTask[] {
    return this.cells.get(`${projectId}|${week.start}`) ?? [];
  }

  state(task: WorkPlanTask): { css: string; label: string } {
    if (task.status === 'done') return { css: 'done', label: 'Feito' };
    if (task.due_date.slice(0, 10) < this.today) return { css: 'late', label: 'Atrasado' };
    if (task.status === 'doing') return { css: 'doing', label: 'Em curso' };
    return { css: 'planned', label: 'Planeado' };
  }
}

/** Duas semanas anteriores, a atual e a seguinte */
function buildWeeks(now: Date): Week[] {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));

  return [-2, -1, 0, 1].map((offset) => {
    const start = new Date(monday);
    start.setDate(start.getDate() + offset * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    return {
      number: isoWeek(start),
      start: toIsoDate(start),
      end: toIsoDate(end),
      current: offset === 0,
    };
  });
}

/** Número da semana ISO 8601 */
function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
}

function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}
