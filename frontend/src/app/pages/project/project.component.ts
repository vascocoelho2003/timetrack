import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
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
  Project,
  TaskList,
  Task,
  TeamMember,
  TimeEntry,
  Comment,
  RecurrenceRule,
  Client,
  TaskDependency,
  DependencyType,
} from '../../core/models';
import { forkJoin, Observable, of } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import * as XLSX from 'xlsx';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environments';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatCheckboxChange } from '@angular/material/checkbox';
import { DragDropModule, CdkDragDrop } from '@angular/cdk/drag-drop';
import { AssigneeSelectComponent } from '../../shared/assignee-select/assignee-select.component';

@Component({
  selector: 'app-project',
  standalone: true,
  imports: [
    FormsModule,
    NumberInputComponent,
    RouterLink,
    MatCheckboxModule,
    DragDropModule,
    AssigneeSelectComponent,
  ],
  styleUrls: ['./project.component.css', './project-actions.css'],
  templateUrl: './project.component.html',
})
export class ProjectComponent implements OnInit, OnDestroy {
  project: Project | null = null;
  lists: TaskList[] = [];
  clients: Client[] = [];
  clientId: number | null = null;
  tasksByList: Record<number, Task[]> = {};
  members: TeamMember[] = [];
  isAdmin = false;
  showNewList = false;
  viewMode: 'board' | 'list' = 'board';
  showOnlyMyTasks = false;
  showOpenTasksOnly = true;
  listSearch = '';
  listFilterList = '';
  listFilterStatus = '';
  listFilterPriority = '';
  listFilterDueDate = '';
  listPage = 1;
  listPageSize = 10;
  boardNavVisible = false;
  boardAtStart = true;
  boardAtEnd = true;
  boardNavLabel = '';
  private boardEl: HTMLElement | null = null;
  private boardResizeObserver?: ResizeObserver;
  private boardMutationObserver?: MutationObserver;
  newListName = '';
  editingListId: number | null = null;
  editingListName = '';
  editingProjectName = false;
  projectNameDraft = '';
  projectNameError = '';
  private savingProjectName = false;
  showNewTaskForm = false;
  newTaskListId = 0;
  newTaskTitle = '';
  newTaskDescription = '';
  newTaskPriority = 'medium';
  newTaskDueDate = '';
  alertOffsetDays: number | null = null;
  newTaskAssignees: number[] = [];
  newExpectedHours: number | null = null;
  newExpectedMinutes: number | null = null;
  showNewSubtaskForm = false;
  newSubtaskTitle = '';
  newSubtaskDescription = '';
  newSubtaskPriority = 'medium';
  newSubtaskDueDate = '';
  newSubtaskAlertOffset: number | null = null;
  newSubtaskAssignees: number[] = [];
  newSubtaskError = '';
  selectedTask: (Task & { comments?: Comment[] }) | null = null;
  editTitle = '';
  editDescription = '';
  editStatus = 'todo';
  editPriority = 'medium';
  editDueDate = '';
  editAlertOffset: number | null = null;
  editExpectedHours: number | null = null;
  editExpectedMinutes: number | null = null;
  editAssignees: number[] = [];
  newComment = '';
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
  selectedFile: File | null = null;
  selectedFileName = '';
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
  editDocsUrl = '';
  docsUrlError = '';
  recurrenceRule: RecurrenceRule | null = null;
  taskDependencies: TaskDependency[] = [];
  newTaskDependencies: TaskDependency[] = [];
  dependencySearch = '';
  selectedPredecessor: Task | null = null;
  dependencyType: DependencyType = 'FF';
  dependencyError = '';
  saveError = '';
  blockingPredecessorId: number | null = null;
  private taskDragged = false;

  constructor(
    private route: ActivatedRoute,
    private location: Location,
    private api: ApiService,
    public auth: AuthService,
    public timer: TimerService,
    private http: HttpClient,
  ) {}

  toggleTaskFilter(event: MatCheckboxChange) {
    if (this.isAdmin) {
      this.showOnlyMyTasks = event.checked;
    } else {
      this.showOnlyMyTasks = !event.checked;
    }
  }

  toggleOpenTasksFilter(event: MatCheckboxChange) {
    this.showOpenTasksOnly = event.checked;
  }

  getTasksForList(listId: number): Task[] {
    const tasks = this.tasksByList[listId] || [];
    const userId = this.currentUserId;

    return tasks.filter((task) => {
      if (this.showOnlyMyTasks && !task.assigneeIds?.includes(userId!))
        return false;
      if (this.showOpenTasksOnly && task.status === 'done') return false;
      return true;
    });
  }

  get currentUserId(): number | undefined {
    return this.auth.currentUser()?.id;
  }

  get isTaskAssignee(): boolean {
    if (!this.selectedTask) return false;
    const uid = this.auth.currentUser()?.id;
    return !!uid && this.selectedTask.assigneeIds.includes(uid);
  }

  get canTrackTime(): boolean {
    return this.isTaskAssignee && this.selectedTask?.status !== 'done';
  }

  get canChangeStatus(): boolean {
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

  get activeOnThisTask(): boolean {
    const active = this.timer.activeEntry();
    return !!active && active.task_id === this.selectedTask?.id;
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

  get hasRegisteredTime(): boolean {
    return this.timeEntries.length > 0 || this.activeOnThisTask;
  }

  ngOnInit() {
    const projectId = +this.route.snapshot.paramMap.get('id')!;
    this.api.getProject(projectId).subscribe((p) => {
      this.project = p;
      this.api.getTeams().subscribe((teams) => {
        const t = teams.find((x) => x.id === p.team_id);
        this.isAdmin = t?.role === 'admin';
      });
      this.api.getTeamMembers(p.team_id).subscribe((m) => (this.members = m));
    });
    this.loadBoard(projectId);
    // vindo do dashboard: ?task=ID abre logo os detalhes da tarefa
    const taskId = Number(this.route.snapshot.queryParamMap.get('task'));
    if (taskId) {
      this.openTask(taskId);
      // tira o parâmetro do URL para um recarregar não voltar a abrir a tarefa
      this.location.replaceState(`/projects/${projectId}`);
    }
    this.timer.refresh();
    this.api.getClients().subscribe((data) => {
      this.clients = data;
    });
  }

  @ViewChild('boardScroller')
  set boardScrollerRef(ref: ElementRef<HTMLElement> | undefined) {
    this.attachBoardObserver(ref?.nativeElement ?? null);
  }

  ngOnDestroy(): void {
    this.boardResizeObserver?.disconnect();
    this.boardMutationObserver?.disconnect();
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.syncBoardNav();
  }

  syncBoardNav(): void {
    const el = this.boardEl;
    if (!el || this.viewMode !== 'board') {
      if (this.boardNavVisible) {
        this.boardNavVisible = false;
      }
      return;
    }

    const visible = el.scrollWidth > el.clientWidth + 4;
    const atStart = el.scrollLeft <= 2;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    const pageSize = Math.max(1, el.clientWidth);
    const total = Math.max(1, Math.ceil(el.scrollWidth / pageSize));
    const current = Math.min(total, Math.floor(el.scrollLeft / pageSize) + 1);
    const label = `${current} / ${total}`;

    if (
      visible !== this.boardNavVisible ||
      atStart !== this.boardAtStart ||
      atEnd !== this.boardAtEnd ||
      label !== this.boardNavLabel
    ) {
      this.boardNavVisible = visible;
      this.boardAtStart = atStart;
      this.boardAtEnd = atEnd;
      this.boardNavLabel = label;
    }
  }

  scrollBoard(direction: -1 | 1): void {
    const el = this.boardEl;
    if (!el) return;
    const column = el.querySelector('.board-column') as HTMLElement | null;
    const amount = (column?.getBoundingClientRect().width ?? 280) + 18;
    el.scrollBy({ left: direction * amount, behavior: 'smooth' });
  }

  private attachBoardObserver(el: HTMLElement | null): void {
    if (this.boardEl === el) return;
    this.boardResizeObserver?.disconnect();
    this.boardMutationObserver?.disconnect();
    this.boardEl = el;
    if (!el) {
      this.boardNavVisible = false;
      return;
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.boardResizeObserver = new ResizeObserver(() => {
        queueMicrotask(() => this.syncBoardNav());
      });
      this.boardResizeObserver.observe(el);
    }
    if (typeof MutationObserver !== 'undefined') {
      this.boardMutationObserver = new MutationObserver(() => {
        queueMicrotask(() => this.syncBoardNav());
      });
      this.boardMutationObserver.observe(el, { childList: true });
    }
    queueMicrotask(() => this.syncBoardNav());
  }

  loadBoard(projectId: number) {
    this.api.getTaskLists(projectId).subscribe((lists) => {
      this.lists = lists;
      for (const list of lists) {
        this.api.getTasks(list.id).subscribe((tasks) => {
          this.tasksByList[list.id] = tasks;
        });
      }
    });
  }

  statusLabel(s: string) {
    return (
      { todo: 'Por fazer', doing: 'Em progresso', done: 'Concluída' }[s] || s
    );
  }

  get listViewTasks(): Array<{ task: Task; listName: string }> {
    const rows: Array<{ task: Task; listName: string }> = [];
    for (const list of this.lists) {
      for (const task of this.tasksByList[list.id] || []) {
        rows.push({ task, listName: list.name });
      }
    }
    return rows;
  }

  get filteredListViewTasks(): Array<{ task: Task; listName: string }> {
    const search = this.listSearch.trim().toLowerCase();
    return this.listViewTasks.filter(({ task, listName }) => {
      const userId = this.currentUserId;
      const matchesMyTasks =
        !this.showOnlyMyTasks || task.assigneeIds?.includes(userId!);
      const matchesOpenTasks =
        !this.showOpenTasksOnly || task.status !== 'done';
      const matchesList =
        !this.listFilterList ||
        this.listFilterList === String(task.task_list_id);
      const matchesStatus =
        !this.listFilterStatus || task.status === this.listFilterStatus;
      const matchesPriority =
        !this.listFilterPriority || task.priority === this.listFilterPriority;
      const matchesSearch =
        !search ||
        task.title.toLowerCase().includes(search) ||
        listName.toLowerCase().includes(search);

      let matchesDueDate = true;
      if (this.listFilterDueDate && task.due_date) {
        const due = new Date(task.due_date);
        const now = new Date();
        const startOfToday = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
        );
        const startOfWeek = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - now.getDay(),
        );
        if (this.listFilterDueDate === 'today') {
          matchesDueDate =
            due >= startOfToday &&
            due < new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);
        } else if (this.listFilterDueDate === 'week') {
          matchesDueDate =
            due >= startOfWeek &&
            due < new Date(startOfWeek.getTime() + 7 * 24 * 60 * 60 * 1000);
        } else if (this.listFilterDueDate === 'overdue') {
          matchesDueDate = due < startOfToday && task.status !== 'done';
        }
      } else if (this.listFilterDueDate && !task.due_date) {
        matchesDueDate = false;
      }
      return (
        matchesMyTasks &&
        matchesOpenTasks &&
        matchesList &&
        matchesStatus &&
        matchesPriority &&
        matchesSearch &&
        matchesDueDate
      );
    });
  }

  get totalListPages(): number {
    return Math.max(
      1,
      Math.ceil(this.filteredListViewTasks.length / this.listPageSize),
    );
  }

  get pagedListViewTasks(): Array<{ task: Task; listName: string }> {
    const start = (this.listPage - 1) * this.listPageSize;
    return this.filteredListViewTasks.slice(start, start + this.listPageSize);
  }

  formatDate(value: string | null) {
    if (!value) return 'Sem prazo';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Sem prazo';
    return date.toLocaleDateString('pt-PT');
  }

  createList() {
    if (!this.project || !this.newListName.trim()) return;
    this.api
      .createTaskList(this.project.id, this.newListName.trim())
      .subscribe((list) => {
        this.lists = [...this.lists, list];
        this.tasksByList[list.id] = [];
        this.newListName = '';
        this.showNewList = false;
      });
  }

  startRenameProject(): void {
    if (!this.isAdmin || !this.project) return;
    this.editingProjectName = true;
    this.projectNameDraft = this.project.name;
    this.projectNameError = '';
    setTimeout(() => {
      const input = document.querySelector(
        '.project-name-input',
      ) as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
  }

  cancelRenameProject(): void {
    this.editingProjectName = false;
    this.projectNameDraft = '';
    this.projectNameError = '';
    this.savingProjectName = false;
  }

  saveProjectName(): void {
    if (!this.project || !this.editingProjectName || this.savingProjectName)
      return;
    const name = this.projectNameDraft.trim();
    if (!name) {
      this.projectNameError = 'O nome do projeto é obrigatório.';
      return;
    }
    if (name === this.project.name) {
      this.cancelRenameProject();
      return;
    }
    this.savingProjectName = true;
    this.api.updateProject(this.project.id, { name }).subscribe({
      next: (updated) => {
        this.project = { ...this.project!, name: updated.name };
        this.savingProjectName = false;
        this.cancelRenameProject();
      },
      error: (err) => {
        this.savingProjectName = false;
        this.projectNameError =
          err.error?.error || 'Não foi possível alterar o nome do projeto.';
      },
    });
  }

  startRenameList(list: TaskList): void {
    this.editingListId = list.id;
    this.editingListName = list.name;
    setTimeout(() => {
      const input = document.querySelector(
        '.list-name-input',
      ) as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
  }

  cancelRenameList(): void {
    this.editingListId = null;
    this.editingListName = '';
  }

  saveListName(list: TaskList): void {
    if (this.editingListId !== list.id) return;
    const name = this.editingListName.trim();
    if (!name || name === list.name) {
      this.cancelRenameList();
      return;
    }
    this.api.updateTaskList(list.id, name).subscribe({
      next: (updated) => {
        this.lists = this.lists.map((item) =>
          item.id === updated.id ? { ...item, name: updated.name } : item,
        );
        this.cancelRenameList();
      },
      error: () => {
        this.cancelRenameList();
      },
    });
  }

  openNewTask(listId: number) {
    this.newTaskListId = listId;
    this.showNewTaskForm = true;
    this.newTaskDependencies = [];
    this.resetDependencyPicker();
  }

  openNewTaskFromList(): void {
    const filteredId = Number(this.listFilterList);
    const listId =
      filteredId && this.lists.some((list) => list.id === filteredId)
        ? filteredId
        : this.lists[0]?.id;
    if (!listId) return;
    this.openNewTask(listId);
  }

  createTask() {
    if (!this.newTaskTitle.trim() || !this.newTaskListId) return;
    this.dependencyError = '';
    const pendingDeps = [...this.newTaskDependencies];
    this.api
      .createTask({
        taskListId: this.newTaskListId,
        title: this.newTaskTitle,
        description: this.newTaskDescription,
        priority: this.newTaskPriority as Task['priority'],
        dueDate: this.newTaskDueDate || null,
        alertOffsetDays: this.alertOffsetDays,
        assigneeIds: this.newTaskAssignees,
        expectedTime: hoursMinutesToSeconds(
          this.newExpectedHours,
          this.newExpectedMinutes,
        ),
      })
      .pipe(
        switchMap((task) => {
          if (!pendingDeps.length) return of(task);
          return forkJoin(
            pendingDeps.map((dep) =>
              this.api.createDependency(
                task.id,
                dep.predecessor,
                dep.dependency_type,
              ),
            ),
          ).pipe(switchMap(() => of(task)));
        }),
      )
      .subscribe({
        next: (task) => {
          const listId = this.newTaskListId;
          this.tasksByList[listId] = [
            task,
            ...(this.tasksByList[listId] || []),
          ];
          this.showNewTaskForm = false;
          this.newTaskTitle = '';
          this.newTaskDescription = '';
          this.newTaskDueDate = '';
          this.alertOffsetDays = null;
          this.newTaskAssignees = [];
          this.newExpectedHours = null;
          this.newExpectedMinutes = null;
          this.newTaskDependencies = [];
          this.resetDependencyPicker();
        },
        error: (err) => {
          this.dependencyError =
            err.error?.error ||
            'Não foi possível criar a tarefa ou as dependências';
        },
      });
  }

  openTaskCard(taskId: number) {
    if (this.taskDragged) return;
    this.openTask(taskId);
  }

  onTaskDragStarted() {
    this.taskDragged = true;
  }

  onTaskDragEnded() {
    setTimeout(() => (this.taskDragged = false));
  }

  dropTask(event: CdkDragDrop<number>) {
    const task = event.item.data as Task | undefined;
    const targetListId = event.container.data;
    if (!task || !targetListId || task.task_list_id === targetListId) {
      setTimeout(() => (this.taskDragged = false));
      return;
    }

    const fromListId = task.task_list_id;
    const moved: Task = { ...task, task_list_id: targetListId };
    this.tasksByList[fromListId] = (this.tasksByList[fromListId] || []).filter(
      (item) => item.id !== task.id,
    );
    const dest = [...(this.tasksByList[targetListId] || [])];
    dest.splice(event.currentIndex, 0, moved);
    this.tasksByList[targetListId] = dest;

    this.api.updateTask(task.id, { taskListId: targetListId }).subscribe({
      next: (updated) => {
        this.tasksByList[targetListId] = (
          this.tasksByList[targetListId] || []
        ).map((item) =>
          item.id === updated.id ? { ...item, ...updated } : item,
        );
        setTimeout(() => (this.taskDragged = false));
      },
      error: () => {
        this.tasksByList[targetListId] = (
          this.tasksByList[targetListId] || []
        ).filter((item) => item.id !== task.id);
        this.tasksByList[fromListId] = [
          task,
          ...(this.tasksByList[fromListId] || []),
        ];
        setTimeout(() => (this.taskDragged = false));
      },
    });
  }

  openTask(taskId: number) {
    this.saveError = '';
    this.blockingPredecessorId = null;
    this.resetDependencyPicker();
    this.resetNewSubtask();
    this.api.getTask(taskId).subscribe((task) => {
      this.selectedTask = task;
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
      this.cancelEditTimeEntry();
      this.timePage = 1;
      this.commentPage = 1;
      this.api
        .getTaskTimeEntries(taskId)
        .subscribe((e) => this.applyTimeEntries(e));
    });
  }

  closeTask() {
    this.selectedTask = null;
    this.clientId = null;
    this.taskDependencies = [];
    this.saveError = '';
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
    this.newSubtaskAlertOffset = null;
    this.newSubtaskAssignees = [];
    this.newSubtaskError = '';
  }

  openParentTask() {
    const parentId = this.selectedTask?.parent_task_id;
    if (parentId) this.openTask(parentId);
  }

  createSubtask() {
    if (!this.selectedTask || this.isSubtask) return;
    if (!this.newSubtaskTitle.trim()) {
      this.newSubtaskError = 'Indique um título para a subtarefa.';
      return;
    }
    this.newSubtaskError = '';
    const parentId = this.selectedTask.id;
    const listId = this.selectedTask.task_list_id;
    this.api
      .createTask({
        parentTaskId: parentId,
        taskListId: listId,
        title: this.newSubtaskTitle.trim(),
        description: this.newSubtaskDescription,
        priority: this.newSubtaskPriority as Task['priority'],
        dueDate: this.newSubtaskDueDate || null,
        alertOffsetDays: this.newSubtaskAlertOffset,
        assigneeIds: this.newSubtaskAssignees,
      })
      .subscribe({
        next: () => {
          this.resetNewSubtask();
          this.openTask(parentId);
          this.reloadList(listId);
        },
        error: (err) => {
          this.newSubtaskError =
            err.error?.error || 'Não foi possível criar a subtarefa.';
        },
      });
  }

  private reloadList(listId: number | null | undefined) {
    if (!listId) return;
    this.api.getTasks(listId).subscribe((tasks) => {
      this.tasksByList[listId] = tasks;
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
        priority: this.editPriority as Task['priority'],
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
        next: (updated) => {
          this.refreshTaskInBoard(updated);
          if (updated.parent_task_id) this.reloadList(updated.task_list_id);
          this.selectedTask = {
            ...this.selectedTask!,
            ...updated,
            assigneeIds: this.editAssignees,
          };
          if (updated.status === 'done') this.timer.refresh();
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
      .updateTask(this.selectedTask.id, {
        status: this.statusToSave(),
      })
      .subscribe({
        next: (updated) => {
          this.refreshTaskInBoard(updated);
          if (updated.parent_task_id) this.reloadList(updated.task_list_id);
          if (this.selectedTask) {
            this.selectedTask = {
              ...this.selectedTask,
              ...updated,
              comments: this.selectedTask.comments,
              assigneeIds: this.selectedTask.assigneeIds,
              subtasks: this.selectedTask.subtasks,
              parent_title: this.selectedTask.parent_title,
            };
          }
          this.editStatus = updated.status || this.editStatus;
          if (updated.status === 'done') {
            this.timer.refresh();
            this.reloadTimeEntries();
          }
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

  private revealSaveError() {
    setTimeout(() => {
      const target = document.querySelector('.error-banner-actions');
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  get currentDependencies(): TaskDependency[] {
    return this.selectedTask ? this.taskDependencies : this.newTaskDependencies;
  }

  get filteredPredecessorTasks(): Task[] {
    const search = this.dependencySearch.trim().toLowerCase();
    if (!search || this.selectedPredecessor) return [];
    const currentId = this.selectedTask?.id;
    const results: Task[] = [];
    for (const list of this.lists) {
      for (const task of this.tasksByList[list.id] || []) {
        if (task.id === currentId) continue;
        if (!task.title.toLowerCase().includes(search)) continue;
        results.push(task);
        if (results.length >= 8) return results;
      }
    }
    return results;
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
    if (!this.selectedPredecessor) {
      this.dependencyError = 'Pesquise e selecione uma tarefa predecessora';
      return;
    }
    const predecessor = this.selectedPredecessor;
    const type = this.dependencyType;

    if (this.selectedTask) {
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
      return;
    }

    const item: TaskDependency = {
      predecessor: predecessor.id,
      successor: 0,
      dependency_type: type,
      predecessor_title: predecessor.title,
    };
    const existing = this.newTaskDependencies.find(
      (d) => d.predecessor === predecessor.id,
    );
    this.newTaskDependencies = existing
      ? this.newTaskDependencies.map((d) =>
          d.predecessor === item.predecessor ? item : d,
        )
      : [...this.newTaskDependencies, item];
    this.resetDependencyPicker();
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
      error: (err) => {
        this.recurrenceMessage =
          err?.error?.message || 'Não foi possível criar a recorrência.';
      },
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

  deleteTask() {
    if (!this.selectedTask) return;
    const hasSubtasks = (this.selectedTask.subtasks?.length || 0) > 0;
    const message = hasSubtasks
      ? 'Eliminar esta tarefa e as respetivas subtarefas?'
      : 'Eliminar esta tarefa?';
    if (!confirm(message)) return;
    const id = this.selectedTask.id;
    const listId = this.selectedTask.task_list_id;
    const parentId = this.selectedTask.parent_task_id;
    this.api.deleteTask(id).subscribe(() => {
      if (parentId) {
        this.openTask(parentId);
        this.reloadList(listId);
        return;
      }
      this.tasksByList[listId] = (this.tasksByList[listId] || []).filter(
        (t) => t.id !== id,
      );
      this.closeTask();
    });
  }

  refreshTaskInBoard(task: Task) {
    if (task.parent_task_id) return;
    const listId = task.task_list_id;
    const arr = this.tasksByList[listId] || [];
    const exists = arr.some((t) => t.id === task.id);
    this.tasksByList[listId] = exists
      ? arr.map((t) => (t.id === task.id ? { ...t, ...task } : t))
      : [{ ...task }, ...arr];
  }

  startTimer() {
    if (!this.canTrackTime || !this.selectedTask) return;
    this.timer.start(this.selectedTask.id).subscribe({
      next: () => this.promoteSelectedTaskToDoing(),
    });
  }

  private statusToSave(): Task['status'] {
    if (this.hasRegisteredTime && this.editStatus === 'todo') return 'doing';
    return this.editStatus as Task['status'];
  }

  private promoteSelectedTaskToDoing() {
    if (!this.selectedTask || this.selectedTask.status !== 'todo') return;
    const updated = { ...this.selectedTask, status: 'doing' as const };
    this.selectedTask = updated;
    this.editStatus = 'doing';
    this.refreshTaskInBoard(updated);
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
      .subscribe((entries) => this.applyTimeEntries(entries));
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

  private applyTimeEntries(entries: TimeEntry[]) {
    this.timeEntries = entries;
    if (!this.selectedTask) return;
    const own = entries.reduce((sum, entry) => sum + (entry.duration || 0), 0);
    const children = (this.selectedTask.subtasks || []).reduce(
      (sum, subtask) => sum + (subtask.total_time || 0),
      0,
    );
    this.selectedTask = { ...this.selectedTask, total_time: own + children };
    this.refreshTaskInBoard(this.selectedTask);
  }

  postComment() {
    if (!this.selectedTask || !this.newComment.trim()) return;
    this.api
      .addComment(this.selectedTask.id, this.newComment.trim())
      .subscribe((c: Comment) => {
        this.selectedTask!.comments = [
          ...(this.selectedTask!.comments || []),
          c,
        ];
        this.newComment = '';
        this.commentPage = this.totalCommentPages;
      });
  }

  deleteComment(commentId: number) {
    if (!this.selectedTask || !confirm('Eliminar este comentário?')) return;
    this.api.deleteComment(this.selectedTask.id, commentId).subscribe(() => {
      this.selectedTask!.comments = (this.selectedTask!.comments || []).filter(
        (c) => c.id !== commentId,
      );
    });
  }

  deleteList(listId: number) {
    if (confirm('Tem a certeza que quer eliminar esta lista?')) {
      this.api.deleteTaskList(listId).subscribe(() => {
        this.lists = this.lists.filter((l) => l.id !== listId);
        delete this.tasksByList[listId];
      });
    }
  }

  deleteProject() {
    if (
      !this.project ||
      !confirm(
        'Tem a certeza que quer eliminar este projeto? Esta ação é irreversível.',
      )
    )
      return;
    this.api.deleteProject(this.project.id).subscribe(() => {
      window.location.href = `/teams/${this.project!.team_id}`;
    });
  }

  onFileSelected(event: any) {
    const target: DataTransfer = <DataTransfer>event.target;
    if (!target.files || target.files.length !== 1) {
      this.selectedFile = null;
      this.selectedFileName = '';
      return;
    }
    this.selectedFile = target.files[0];
    this.selectedFileName = this.selectedFile.name;
  }

  submitExcel() {
    if (!this.selectedFile || !this.project) return;
    const reader: FileReader = new FileReader();
    reader.onload = (e: any) => {
      const binaryStr: string = e.target.result;
      const workbook = XLSX.read(binaryStr, { type: 'binary' });

      workbook.SheetNames.forEach((sheetName) => {
        const worksheet = workbook.Sheets[sheetName];
        const data = XLSX.utils.sheet_to_json(worksheet);

        this.http
          .post(
            `${environment.apiUrl}/import/${this.project?.team_id}/${this.project?.id}`,
            data,
          )
          .subscribe({
            next: () => {
              console.log(`Importação da folha "${sheetName}" concluída.`);
              this.selectedFile = null;
              this.selectedFileName = '';
              this.reloadBoard();
            },
            error: (err) => {
              console.error(`Erro ao importar a folha "${sheetName}"`, err);
            },
          });
      });
    };

    reader.readAsBinaryString(this.selectedFile);
  }

  reloadBoard() {
    if (!this.project) return;
    this.loadBoard(this.project.id);
  }
}
