import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { Location } from '@angular/common';
import { NumberInputComponent } from '../../shared/number-input/number-input.component';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import {
  TimerService,
  formatDuration,
  formatTimeRange,
  toDateTimeLocal,
  durationToHoursMinutes,
  hoursMinutesToSeconds,
} from '../../core/timer.service';
import {
  Comment,
  Task,
  Task_proj,
  TaskList,
  TeamMember,
  TimeEntry,
  RecurrenceRule,
  Client,
  TaskDependency,
  DependencyType,
  Project,
} from '../../core/models';
import { forkJoin } from 'rxjs';
import { FullCalendarModule } from '@fullcalendar/angular';
import { CalendarOptions, EventInput } from '@fullcalendar/core';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import ptLocale from '@fullcalendar/core/locales/pt';
import { AssigneeSelectComponent } from '../../shared/assignee-select/assignee-select.component';

@Component({
  selector: 'app-my-tasks',
  standalone: true,
  imports: [FormsModule, NumberInputComponent, FullCalendarModule, AssigneeSelectComponent],
  templateUrl: './my-tasks.component.html',
  styleUrls: ['./my-tasks.component.css', '../project/project-actions.css'],
})
export class MyTasksComponent implements OnInit {
  tasks: Task_proj[] = [];
  selectedTask:
    | (Task & {
        project_id?: number | null;
        project_name?: string | null;
        task_list_name?: string | null;
        team_id?: number | null;
        comments?: Comment[];
      })
    | null = null;
  members: TeamMember[] = [];
  clients: Client[] = [];
  clientId: number | null = null;
  isAdmin = false;
  editTitle = '';
  editDescription = '';
  editStatus: Task['status'] = 'todo';
  editPriority: Task['priority'] = 'medium';
  editDueDate = '';
  editAlertOffset: number | null = null;
  editExpectedHours: number | null = null;
  editExpectedMinutes: number | null = null;
  editAssignees: number[] = [];
  editDocsUrl = '';
  docsUrlError = '';
  newComment = '';
  viewMode: 'list' | 'calendar' = 'list';
  timeEntries: TimeEntry[] = [];
  timePage = 1;
  timePageSize = 5;
  commentPage = 1;
  commentPageSize = 5;
  editingTimeEntryId: number | null = null;
  editTimeStart = '';
  editTimeEnd = '';
  timeEntryError = '';
  fmt = formatDuration;
  recurrenceRuleType = 'fixed_day';
  recurrenceFrequency = 'daily';
  recurrenceInterval = 1;
  recurrenceWeekday = 'monday';
  recurrenceDayOfMonth = 1;
  recurrenceMonthOfYear = 1;
  recurrenceStartDate = '';
  recurrenceEndDate = '';
  recurrenceMessage = '';
  showRecurrenceModal = false;
  recurrenceRule: RecurrenceRule | null = null;
  saveError = '';
  taskDependencies: TaskDependency[] = [];
  predecessorCandidates: Task[] = [];
  dependencySearch = '';
  selectedPredecessor: Task | null = null;
  dependencyType: DependencyType = 'FF';
  dependencyError = '';
  blockingPredecessorId: number | null = null;

  search = '';
  filterProject = '';
  filterList = '';
  filterStatus = '';
  filterPriority = '';
  filterDueDate = '';
  filterClient = '';
  page = 1;
  pageSize = 10;

  showNewTaskForm = false;
  userProjects: Project[] = [];
  newTaskLists: TaskList[] = [];
  newTaskTitle = '';
  newTaskDescription = '';
  newTaskPriority = 'medium';
  newTaskDueDate = '';
  newTaskProjectId: number | null = null;
  newTaskListId: number | null = null;
  newTaskError = '';
  newExpectedHours: number | null = null;
  newExpectedMinutes: number | null = null;
  showNewSubtaskForm = false;
  newSubtaskTitle = '';
  newSubtaskDescription = '';
  newSubtaskPriority: Task['priority'] = 'medium';
  newSubtaskDueDate = '';
  newSubtaskError = '';

  calendarOptions: CalendarOptions = {
    initialView: 'dayGridMonth',
    locale: ptLocale,
    plugins: [dayGridPlugin, interactionPlugin],
    height: 'auto',
    headerToolbar: {
      left: 'prev,next today',
      center: 'title',
      right: '',
    },
    events: [],
    eventClick: (info) => {
      const task = info.event.extendedProps['task'] as Task_proj | undefined;
      if (task) this.openTask(task);
    },
    dateClick: (info) => {
      this.openNewTaskForm(info.dateStr);
    },
  };

  constructor(
    private api: ApiService,
    private route: ActivatedRoute,
    private location: Location,
    public auth: AuthService,
    public timer: TimerService,
  ) {}

  ngOnInit(): void {
    this.route.queryParams.subscribe((params) => {
      this.filterStatus = params['status'] || '';
      this.filterDueDate = params['dueDate'] || '';
      this.filterPriority = params['priority'] || '';
      this.resetPage();
    });
    this.loadTasks();
    const taskId = Number(this.route.snapshot.queryParamMap.get('task'));
    if (taskId) {
      this.openTask({ id: taskId });
      this.location.replaceState('/my-tasks');
    }
    this.timer.refresh();
    this.api.getClients().subscribe((clients) => {
      this.clients = clients;
    });
    this.api.getUserProjects().subscribe((projects) => {
      this.userProjects = projects;
    });
  }

  loadTasks() {
    this.api.getUserTasks().subscribe((tasks) => {
      this.tasks = tasks;
      this.page = 1;
      this.syncCalendarEvents();
    });
  }

  openNewTaskForm(dueDate?: string) {
    this.showNewTaskForm = true;
    this.newTaskError = '';
    this.newTaskTitle = '';
    this.newTaskDescription = '';
    this.newTaskPriority = 'medium';
    this.newTaskDueDate = dueDate?.slice(0, 10) || '';
    this.newTaskProjectId = null;
    this.newTaskListId = null;
    this.newTaskLists = [];
    this.newExpectedHours = null;
    this.newExpectedMinutes = null;
  }

  onNewTaskProjectChange() {
    this.newTaskListId = null;
    this.newTaskLists = [];
    if (!this.newTaskProjectId) return;
    this.api.getTaskLists(this.newTaskProjectId).subscribe((lists) => {
      this.newTaskLists = lists;
    });
  }

  createMyTask() {
    if (!this.newTaskTitle.trim()) {
      this.newTaskError = 'Indique um título para a tarefa.';
      return;
    }
    if (this.newTaskProjectId && !this.newTaskListId) {
      this.newTaskError = 'Escolha a lista da tarefa.';
      return;
    }
    this.newTaskError = '';
    this.api
      .createTask({
        taskListId: this.newTaskListId,
        title: this.newTaskTitle.trim(),
        description: this.newTaskDescription,
        priority: this.newTaskPriority,
        dueDate: this.newTaskDueDate || null,
        expectedTime: hoursMinutesToSeconds(
          this.newExpectedHours,
          this.newExpectedMinutes,
        ),
      })
      .subscribe({
        next: () => {
          this.showNewTaskForm = false;
          this.loadTasks();
        },
        error: (err) => {
          this.newTaskError =
            err.error?.error || 'Não foi possível criar a tarefa.';
        },
      });
  }

  setViewMode(mode: 'list' | 'calendar') {
    this.viewMode = mode;
    if (mode === 'calendar') this.syncCalendarEvents();
  }

  syncCalendarEvents() {
    this.calendarOptions = {
      ...this.calendarOptions,
      events: this.buildCalendarEvents(),
    };
  }

  buildCalendarEvents(): EventInput[] {
    return this.filteredTasks
      .filter(
        (task): task is Task_proj & { due_date: string } => !!task.due_date,
      )
      .map((task) => {
        const color = this.getTaskColor(task);
        return {
          id: String(task.id),
          title: task.title,
          start: task.due_date.slice(0, 10),
          allDay: true,
          backgroundColor: color,
          borderColor: color,
          extendedProps: { task },
        };
      });
  }

  getTaskColor(task: Task_proj) {
    if (task.status === 'done') return '#16a34a';

    if (task.priority === 'high') return '#dc2626';

    if (task.priority === 'medium') return '#f59e0b';

    return '#3b82f6';
  }

  get projects() {
    return [
      ...new Map(
        this.tasks.map((task) => [
          task.project_id ?? 'personal',
          task.project_name || 'Pessoal',
        ]),
      ).entries(),
    ];
  }

  get lists() {
    return [
      ...new Map(
        this.tasks
          .filter((task) => task.task_list_id != null)
          .map((task) => [task.task_list_id, task.task_list_name]),
      ).entries(),
    ];
  }

  get filteredTasks(): Task_proj[] {
    const search = this.search.trim().toLowerCase();
    const today = new Date();
    const startToday = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    const startTomorrow = new Date(startToday);
    startTomorrow.setDate(startToday.getDate() + 1);
    const startWeek = new Date(startToday);
    startWeek.setDate(startToday.getDate() - startToday.getDay());
    return this.tasks.filter((task) => {
      const due = task.due_date ? new Date(task.due_date) : null;
      const matchesSearch =
        !search ||
        task.title.toLowerCase().includes(search) ||
        (task.project_name || 'pessoal').toLowerCase().includes(search) ||
        (task.task_list_name || '').toLowerCase().includes(search);
      const matchesDue =
        !this.filterDueDate ||
        (!!due &&
          (this.filterDueDate === 'today'
            ? due >= startToday &&
              due < new Date(startToday.getTime() + 86400000)
            : this.filterDueDate === 'week'
              ? due >= startWeek &&
                due < new Date(startWeek.getTime() + 7 * 86400000)
              : this.filterDueDate === 'overdue'
                ? due < startTomorrow && task.status !== 'done'
                : due < startTomorrow));
      return (
        matchesSearch &&
        (!this.filterProject ||
          String(task.project_id ?? 'personal') === this.filterProject) &&
        (!this.filterList || String(task.task_list_id) === this.filterList) &&
        (!this.filterStatus || task.status === this.filterStatus) &&
        (!this.filterPriority || task.priority === this.filterPriority) &&
        (!this.filterClient ||
          (this.filterClient === 'none'
            ? !task.client_id
            : String(task.client_id) === this.filterClient)) &&
        matchesDue
      );
    });
  }

  get totalPages() {
    return Math.max(1, Math.ceil(this.filteredTasks.length / this.pageSize));
  }

  get pagedTasks() {
    this.page = Math.min(this.page, this.totalPages);
    const start = (this.page - 1) * this.pageSize;
    return this.filteredTasks.slice(start, start + this.pageSize);
  }

  resetPage() {
    this.page = 1;
    this.syncCalendarEvents();
  }

  statusLabel(status: string) {
    return (
      { todo: 'Por fazer', doing: 'Em progresso', done: 'Concluída' }[status] ||
      status
    );
  }

  formatDate(value: string | null) {
    if (!value) return 'Sem prazo';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? 'Sem prazo'
      : date.toLocaleDateString('pt-PT');
  }

  get isTaskAssignee() {
    return !!this.selectedTask?.assigneeIds.includes(
      this.auth.currentUser()?.id || 0,
    );
  }

  get canTrackTime() {
    return this.isTaskAssignee && this.selectedTask?.status !== 'done';
  }

  get canChangeStatus() {
    return this.isAdmin || this.isTaskAssignee;
  }

  get isSubtask(): boolean {
    return !!this.selectedTask?.parent_task_id;
  }

  get canManageSubtasks(): boolean {
    return this.isAdmin && !this.isSubtask;
  }

  get actualTimeSeconds(): number {
    const own = this.timeEntries.reduce(
      (sum, entry) => sum + (entry.duration || 0),
      0,
    );
    const running = this.activeOnThisTask ? this.timer.elapsedSeconds() : 0;
    const children = (this.selectedTask?.subtasks || []).reduce(
      (sum, subtask) => sum + (subtask.total_time || 0),
      0,
    );
    return own + running + children;
  }

  get displayedExpectedSeconds(): number | null {
    if (this.isAdmin && !this.isSubtask) {
      return hoursMinutesToSeconds(
        this.editExpectedHours,
        this.editExpectedMinutes,
      );
    }
    return this.selectedTask?.expected_time ?? null;
  }

  get timeVarianceLabel(): string {
    const expected = this.displayedExpectedSeconds;
    if (!expected) return '';
    const diff = this.actualTimeSeconds - expected;
    if (diff === 0) return 'Dentro do esperado';
    if (diff > 0) return `${this.fmt(diff)} acima do esperado`;
    return `${this.fmt(-diff)} abaixo do esperado`;
  }

  get timeVarianceState(): 'over' | 'under' | 'even' | '' {
    const expected = this.displayedExpectedSeconds;
    if (!expected) return '';
    const diff = this.actualTimeSeconds - expected;
    if (diff > 0) return 'over';
    if (diff < 0) return 'under';
    return 'even';
  }

  get subtaskProgressLabel(): string {
    const total = this.selectedTask?.subtasks?.length || 0;
    if (!total) return '';
    const done = (this.selectedTask?.subtasks || []).filter(
      (subtask) => subtask.status === 'done',
    ).length;
    return `${done}/${total}`;
  }

  get activeOnThisTask() {
    return this.timer.activeEntry()?.task_id === this.selectedTask?.id;
  }

  get completionDate(): string {
    if (this.editStatus !== 'done') return '';
    const stored = this.selectedTask?.completed_at;
    if (stored) return String(stored).slice(0, 10);
    if (this.selectedTask?.status === 'done') return '';
    const now = new Date();
    return [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    ].join('-');
  }

  get hasRegisteredTime() {
    return this.timeEntries.length > 0 || this.activeOnThisTask;
  }

  openTask(row: { id: number } & Partial<Task_proj>) {
    this.saveError = '';
    this.blockingPredecessorId = null;
    this.resetDependencyPicker();
    this.resetNewSubtask();
    const context = {
      project_id: row.project_id ?? this.selectedTask?.project_id ?? null,
      project_name: row.project_name ?? this.selectedTask?.project_name ?? null,
      task_list_name:
        row.task_list_name ?? this.selectedTask?.task_list_name ?? null,
      team_id: row.team_id ?? this.selectedTask?.team_id ?? null,
    };
    this.api.getTask(row.id).subscribe((task) => {
      this.selectedTask = {
        ...task,
        ...context,
      };
      this.editTitle = task.title;
      this.editDescription = task.description;
      this.editStatus = task.status;
      this.editPriority = task.priority;
      this.editDueDate = task.due_date?.slice(0, 10) || '';
      this.editAlertOffset = task.next_alert_date
        ? (task.alert_offset_days ?? null)
        : null;
      const expected = durationToHoursMinutes(task.expected_time);
      this.editExpectedHours = expected.hours;
      this.editExpectedMinutes = expected.minutes;
      this.editDocsUrl = task.docs_url || '';
      this.docsUrlError = '';
      this.editAssignees = [...task.assigneeIds];
      this.clientId = task.client_id ?? null;
      this.taskDependencies = task.dependencies || [];
      this.resetRecurrenceForm(task.recurrence);
      this.loadPredecessorCandidates({ id: task.id, ...context });
      if (context.team_id) {
        this.api
          .getTeamMembers(context.team_id)
          .subscribe((members) => (this.members = members));
        this.api
          .getTeams()
          .subscribe(
            (teams) =>
              (this.isAdmin = teams.some(
                (team) => team.id === context.team_id && team.role === 'admin',
              )),
          );
      } else {
        this.members = [];
        this.isAdmin = true;
      }
      this.cancelEditTimeEntry();
      this.timePage = 1;
      this.commentPage = 1;
      this.api
        .getTaskTimeEntries(row.id)
        .subscribe((entries) => (this.timeEntries = entries));
    });
  }

  closeTask() {
    this.selectedTask = null;
    this.isAdmin = false;
    this.clientId = null;
    this.editDocsUrl = '';
    this.docsUrlError = '';
    this.saveError = '';
    this.taskDependencies = [];
    this.predecessorCandidates = [];
    this.blockingPredecessorId = null;
    this.cancelEditTimeEntry();
    this.resetDependencyPicker();
    this.resetNewSubtask();
  }

  resetNewSubtask() {
    this.showNewSubtaskForm = false;
    this.newSubtaskTitle = '';
    this.newSubtaskDescription = '';
    this.newSubtaskPriority = 'medium';
    this.newSubtaskDueDate = '';
    this.newSubtaskError = '';
  }

  openParentTask() {
    const parentId = this.selectedTask?.parent_task_id;
    if (!parentId) return;
    const parent = this.tasks.find((task) => task.id === parentId);
    this.openTask(parent || { id: parentId });
  }

  createSubtask() {
    if (!this.selectedTask || this.isSubtask) return;
    if (!this.newSubtaskTitle.trim()) {
      this.newSubtaskError = 'Indique um título para a subtarefa.';
      return;
    }
    this.newSubtaskError = '';
    const parentId = this.selectedTask.id;
    this.api
      .createTask({
        parentTaskId: parentId,
        taskListId: this.selectedTask.task_list_id,
        title: this.newSubtaskTitle.trim(),
        description: this.newSubtaskDescription,
        priority: this.newSubtaskPriority,
        dueDate: this.newSubtaskDueDate || null,
      })
      .subscribe({
        next: () => {
          this.resetNewSubtask();
          this.openTask({
            id: parentId,
            project_id: this.selectedTask?.project_id,
            project_name: this.selectedTask?.project_name,
            task_list_name: this.selectedTask?.task_list_name,
            team_id: this.selectedTask?.team_id,
          });
          this.loadTasks();
        },
        error: (err) => {
          this.newSubtaskError =
            err.error?.error || 'Não foi possível criar a subtarefa.';
        },
      });
  }

  saveTask() {
    if (!this.selectedTask) return;
    const docsUrl = this.normalizeDocsUrl(this.editDocsUrl);
    if (docsUrl === false) {
      this.docsUrlError =
        'Indique um URL válido, por exemplo https://exemplo.com';
      return;
    }
    this.docsUrlError = '';
    this.editDocsUrl = docsUrl;
    this.saveError = '';
    this.blockingPredecessorId = null;
    this.api
      .updateTask(this.selectedTask.id, {
        title: this.editTitle,
        description: this.editDescription,
        status: this.statusToSave(),
        priority: this.editPriority,
        dueDate: this.editDueDate || null,
        alertOffsetDays: this.editAlertOffset ?? null,
        assigneeIds: this.editAssignees,
        clientId: this.clientId,
        docs_url: docsUrl,
        expectedTime: this.isSubtask
          ? undefined
          : hoursMinutesToSeconds(
              this.editExpectedHours,
              this.editExpectedMinutes,
            ),
      })
      .subscribe({
        next: () => {
          if (this.editStatus === 'done') this.timer.refresh();
          this.loadTasks();
          this.closeTask();
        },
        error: (err) => {
          this.saveError =
            err.error?.error || 'Não foi possível guardar a tarefa';
          this.blockingPredecessorId =
            err.error?.blockingDependency?.predecessor ?? null;
          this.revealSaveError();
        },
      });
  }

  onDocsUrlChange() {
    this.docsUrlError = '';
  }

  private normalizeDocsUrl(value: string): string | false {
    const trimmed = value.trim();
    if (!trimmed) return '';
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    try {
      const url = new URL(withProtocol);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      if (url.hostname !== 'localhost' && !url.hostname.includes('.'))
        return false;
      return url.toString();
    } catch {
      return false;
    }
  }

  saveStatusOnly() {
    if (!this.selectedTask) return;
    this.saveError = '';
    this.blockingPredecessorId = null;
    this.api
      .updateTask(this.selectedTask.id, { status: this.statusToSave() })
      .subscribe({
        next: (updated) => {
          const status = updated.status || this.statusToSave();
          if (this.selectedTask) {
            this.selectedTask = {
              ...this.selectedTask,
              status,
              completed_at: updated.completed_at ?? null,
              subtasks: this.selectedTask.subtasks,
              parent_title: this.selectedTask.parent_title,
            };
          }
          this.editStatus = status;
          if (status === 'done') {
            this.timer.refresh();
            this.reloadTimeEntries();
          }
          this.loadTasks();
        },
        error: (err) => {
          this.saveError =
            err.error?.error || 'Não foi possível alterar o estado';
          this.blockingPredecessorId =
            err.error?.blockingDependency?.predecessor ?? null;
          this.editStatus = this.selectedTask?.status || this.editStatus;
          this.revealSaveError();
        },
      });
  }

  private loadPredecessorCandidates(row: { id: number } & Partial<Task_proj>) {
    this.predecessorCandidates = [];
    if (!row.project_id) {
      this.predecessorCandidates = this.tasks
        .filter((task) => task.id !== row.id)
        .map((task) => ({ id: task.id, title: task.title }) as Task);
      return;
    }
    this.api.getTaskLists(row.project_id).subscribe((lists) => {
      if (!lists.length) return;
      forkJoin(lists.map((list) => this.api.getTasks(list.id))).subscribe(
        (groups) => {
          this.predecessorCandidates = groups.flat();
        },
      );
    });
  }

  get filteredPredecessorTasks(): Task[] {
    const search = this.dependencySearch.trim().toLowerCase();
    if (!search || this.selectedPredecessor) return [];
    const currentId = this.selectedTask?.id;
    return this.predecessorCandidates
      .filter(
        (task) =>
          task.id !== currentId && task.title.toLowerCase().includes(search),
      )
      .slice(0, 8);
  }

  dependencyTypeLabel(type: string) {
    return (
      {
        FS: 'FS — Finish to Start',
        SS: 'SS — Start to Start',
        FF: 'FF — Finish to Finish',
        SF: 'SF — Start to Finish',
      }[type] || type
    );
  }

  selectPredecessor(task: Task) {
    this.selectedPredecessor = task;
    this.dependencySearch = task.title;
    this.dependencyError = '';
  }

  onDependencySearchChange() {
    if (
      this.selectedPredecessor &&
      this.dependencySearch !== this.selectedPredecessor.title
    ) {
      this.selectedPredecessor = null;
    }
    this.dependencyError = '';
  }

  resetDependencyPicker() {
    this.dependencySearch = '';
    this.selectedPredecessor = null;
    this.dependencyType = 'FF';
    this.dependencyError = '';
  }

  addDependency() {
    if (!this.selectedTask || !this.selectedPredecessor) {
      this.dependencyError = 'Pesquise e selecione uma tarefa predecessora';
      return;
    }
    const predecessor = this.selectedPredecessor;
    const type = this.dependencyType;
    const existing = this.taskDependencies.find(
      (d) => d.predecessor === predecessor.id,
    );
    const request = existing
      ? this.api.updateDependency(this.selectedTask.id, predecessor.id, type)
      : this.api.createDependency(this.selectedTask.id, predecessor.id, type);

    request.subscribe({
      next: (dep) => {
        if (existing) {
          this.taskDependencies = this.taskDependencies.map((d) =>
            d.predecessor === dep.predecessor ? { ...d, ...dep } : d,
          );
        } else {
          this.taskDependencies = [...this.taskDependencies, dep];
        }
        this.resetDependencyPicker();
      },
      error: (err) => {
        this.dependencyError =
          err.error?.error || 'Não foi possível guardar a dependência';
      },
    });
  }

  private revealSaveError() {
    setTimeout(() => {
      const target = document.querySelector('.error-banner-actions');
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  resetRecurrenceForm(rule: RecurrenceRule | null = null) {
    this.recurrenceRule = rule;
    this.recurrenceRuleType = rule?.rule_type || 'fixed_day';
    this.recurrenceFrequency = rule?.frequency || 'daily';
    this.recurrenceInterval = rule?.interval || 1;
    this.recurrenceWeekday = rule?.weekday || 'monday';
    this.recurrenceDayOfMonth = rule?.day_of_month || 1;
    this.recurrenceMonthOfYear = rule?.month_of_year || 1;
    this.recurrenceStartDate = this.editDueDate;
    this.recurrenceEndDate = rule?.end_date?.slice(0, 10) || '';
    this.recurrenceMessage = '';
    this.showRecurrenceModal = false;
  }

  get recurrenceSummary(): string {
    const r = this.recurrenceRule;
    if (!r) return '';
    const n = Number(r.interval) || 1;
    const units: Record<string, [string, string, string]> = {
      daily: ['Todos os dias', 'dias', ''],
      weekly: ['Todas as semanas', 'semanas', ''],
      monthly: ['Todos os meses', 'meses', ''],
      yearly: ['Todos os anos', 'anos', ''],
    };
    const [every, plural] = units[r.frequency] || ['', '', ''];
    let text = n > 1 ? `A cada ${n} ${plural}` : every;
    if (r.frequency === 'weekly' && r.weekday) {
      const days: Record<string, string> = {
        monday: 'segunda-feira',
        tuesday: 'terça-feira',
        wednesday: 'quarta-feira',
        thursday: 'quinta-feira',
        friday: 'sexta-feira',
        saturday: 'sábado',
        sunday: 'domingo',
      };
      text += ` (${days[r.weekday] || r.weekday})`;
    }
    if (r.frequency === 'monthly' && r.day_of_month) {
      text += `, dia ${r.day_of_month}`;
    }
    if (r.frequency === 'yearly' && r.day_of_month && r.month_of_year) {
      const months = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
      text += `, a ${r.day_of_month} de ${months[r.month_of_year - 1]}`;
    }
    text += r.rule_type === 'business_day' ? ' · Dia útil' : ' · Dia fixo';
    if (r.end_date) {
      const [y, m, d] = r.end_date.slice(0, 10).split('-');
      text += ` · até ${d}/${m}/${y}`;
    }
    return text;
  }

  openRecurrenceModal() {
    if (!this.selectedTask?.due_date) return;
    this.resetRecurrenceForm(this.recurrenceRule);
    this.showRecurrenceModal = true;
  }

  closeRecurrenceModal() {
    this.showRecurrenceModal = false;
    this.recurrenceMessage = '';
  }

  createRecurrence() {
    if (!this.selectedTask) return;
    const payload: Record<string, unknown> = {
      frequency: this.recurrenceFrequency,
      interval: this.recurrenceInterval,
      start_date: this.recurrenceStartDate || this.editDueDate || null,
      end_date: this.recurrenceEndDate || null,
      rule_type: this.recurrenceRuleType,
    };
    const editing = !!this.recurrenceRule;
    const request = this.recurrenceRule
      ? this.api.updateRecurrence(this.selectedTask.id, payload)
      : this.api.createRecurrence(this.selectedTask.id, payload);
    request.subscribe({
      next: (response) => {
        this.recurrenceRule =
          (response as { recurrence?: RecurrenceRule }).recurrence ||
          this.recurrenceRule;
        this.recurrenceMessage = editing
          ? 'Recorrência atualizada com sucesso.'
          : 'Recorrência criada com sucesso.';
        this.showRecurrenceModal = false;
        if (this.selectedTask) {
          this.selectedTask = {
            ...this.selectedTask,
            recurrence: this.recurrenceRule,
          };
        }
      },
      error: (error) =>
        (this.recurrenceMessage =
          error?.error?.message || 'Não foi possível criar a recorrência.'),
    });
  }

  deleteRecurrence() {
    if (!this.selectedTask || !this.recurrenceRule) return;
    if (!confirm('Eliminar a recorrência desta tarefa?')) return;
    this.api.deleteRecurrence(this.selectedTask.id).subscribe({
      next: () => {
        this.resetRecurrenceForm(null);
        this.recurrenceMessage = 'Recorrência eliminada com sucesso.';
        if (this.selectedTask) {
          this.selectedTask = { ...this.selectedTask, recurrence: null };
        }
      },
      error: (error) =>
        (this.recurrenceMessage =
          error?.error?.message || 'Não foi possível eliminar a recorrência.'),
    });
  }

  startTimer() {
    if (!this.canTrackTime || !this.selectedTask) return;
    this.timer.start(this.selectedTask.id).subscribe({
      next: () => this.promoteSelectedTaskToDoing(),
    });
  }

  private statusToSave(): Task['status'] {
    if (this.hasRegisteredTime && this.editStatus === 'todo') return 'doing';
    return this.editStatus;
  }

  private promoteSelectedTaskToDoing() {
    if (!this.selectedTask || this.selectedTask.status !== 'todo') return;
    this.selectedTask = { ...this.selectedTask, status: 'doing' };
    this.editStatus = 'doing';
    this.tasks = this.tasks.map((task) =>
      task.id === this.selectedTask!.id ? { ...task, status: 'doing' } : task,
    );
    this.syncCalendarEvents();
  }

  stopTimer() {
    this.timer.stop().subscribe(() => this.reloadTimeEntries());
  }

  canManageTimeEntry(entry: TimeEntry): boolean {
    return (
      this.isAdmin ||
      this.auth.isAdmin ||
      entry.user_id === this.auth.currentUser()?.id
    );
  }

  formatEntryRange(entry: TimeEntry): string {
    return formatTimeRange(entry.start, entry.end);
  }

  startEditTimeEntry(entry: TimeEntry) {
    this.editingTimeEntryId = entry.id;
    this.editTimeStart = toDateTimeLocal(entry.start);
    this.editTimeEnd = toDateTimeLocal(entry.end);
    this.timeEntryError = '';
  }

  cancelEditTimeEntry() {
    this.editingTimeEntryId = null;
    this.editTimeStart = '';
    this.editTimeEnd = '';
    this.timeEntryError = '';
  }

  saveTimeEntry() {
    if (!this.editingTimeEntryId) return;
    const start = new Date(this.editTimeStart);
    const end = new Date(this.editTimeEnd);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      this.timeEntryError = 'Indique uma data de início e de fim válidas';
      return;
    }
    if (end.getTime() <= start.getTime()) {
      this.timeEntryError = 'O fim tem de ser depois do início';
      return;
    }
    this.timeEntryError = '';
    this.api
      .updateTimeEntry(this.editingTimeEntryId, {
        start: start.toISOString(),
        end: end.toISOString(),
      })
      .subscribe({
        next: () => {
          this.cancelEditTimeEntry();
          this.reloadTimeEntries();
        },
        error: (err) => {
          this.timeEntryError =
            err.error?.error || 'Não foi possível atualizar o registo';
        },
      });
  }

  deleteTimeEntry(entry: TimeEntry) {
    if (!confirm('Eliminar este registo de tempo?')) return;
    this.api.deleteTimeEntry(entry.id).subscribe({
      next: () => {
        if (this.editingTimeEntryId === entry.id) this.cancelEditTimeEntry();
        this.reloadTimeEntries();
      },
    });
  }

  private reloadTimeEntries() {
    if (!this.selectedTask) return;
    this.api
      .getTaskTimeEntries(this.selectedTask.id)
      .subscribe((entries) => (this.timeEntries = entries));
  }

  get totalTimePages(): number {
    return Math.max(1, Math.ceil(this.timeEntries.length / this.timePageSize));
  }

  get pagedTimeEntries(): TimeEntry[] {
    this.timePage = Math.min(this.timePage, this.totalTimePages);
    const start = (this.timePage - 1) * this.timePageSize;
    return this.timeEntries.slice(start, start + this.timePageSize);
  }

  get comments(): Comment[] {
    return this.selectedTask?.comments || [];
  }

  get totalCommentPages(): number {
    return Math.max(1, Math.ceil(this.comments.length / this.commentPageSize));
  }

  get pagedComments(): Comment[] {
    this.commentPage = Math.min(this.commentPage, this.totalCommentPages);
    const start = (this.commentPage - 1) * this.commentPageSize;
    return this.comments.slice(start, start + this.commentPageSize);
  }

  postComment() {
    if (!this.selectedTask || !this.newComment.trim()) return;
    this.api
      .addComment(this.selectedTask.id, this.newComment.trim())
      .subscribe((comment) => {
        this.selectedTask!.comments = [
          ...(this.selectedTask!.comments || []),
          comment,
        ];
        this.newComment = '';
        this.commentPage = this.totalCommentPages;
      });
  }

  deleteComment(commentId: number) {
    if (!this.selectedTask || !confirm('Eliminar este comentário?')) return;
    this.api.deleteComment(this.selectedTask.id, commentId).subscribe(() => {
      this.selectedTask!.comments = (this.selectedTask!.comments || []).filter(
        (comment) => comment.id !== commentId,
      );
    });
  }

  deleteTask() {
    if (!this.selectedTask || !this.isAdmin) return;
    const hasSubtasks = (this.selectedTask.subtasks?.length || 0) > 0;
    const message = hasSubtasks
      ? 'Eliminar esta tarefa e as respetivas subtarefas?'
      : 'Eliminar esta tarefa?';
    if (!confirm(message)) return;
    const parentId = this.selectedTask.parent_task_id;
    const context = {
      project_id: this.selectedTask.project_id,
      project_name: this.selectedTask.project_name,
      task_list_name: this.selectedTask.task_list_name,
      team_id: this.selectedTask.team_id,
    };
    this.api.deleteTask(this.selectedTask.id).subscribe(() => {
      this.loadTasks();
      if (parentId) {
        this.openTask({ id: parentId, ...context });
        return;
      }
      this.closeTask();
    });
  }
}
