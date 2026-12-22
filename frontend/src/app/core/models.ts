export interface User {
  id: number;
  email: string;
  username: string;
  department_id?: number | null;
  department_name?: string | null;
  profile?: 'admin' | 'user' | 'master';
}

export interface Client {
  id: number;
  user_id: number;
  client_type: string;
  name: string;
}

export interface ColaboratorClientReport {
  title: string;
  status: string;
  due_date: string;
  task_id: number;
  duration: number;
  ultima_atualizacao: string;
}

export interface ClientReport {
  user_id: number;
  username: string;
  total_tarefas: number;
  tempo_total: number;
  ultima_atualizacao: string;
}

export interface personal_report {
  id: number;
  client_type: string;
  nr_tarefas: number;
  duration: number;
  name: string;
}

export interface DepartmentName {
  name: string;
}

export interface getDepartment {
  department: DepartmentName;
}

export interface IndividualClientReport {
  title: string;
  status: string;
  due_date: string;
  task_id: number;
  user_id: number;
  duration: number;
  ultima_atualizacao: string;
}

export interface DashboardData {
  id: number;
  username: string;
  total_teams: number;
  total_projects: number;
  total_tasks: number;
  todo_tasks: number;
  closed_tasks: number;
  total_hours: number;
  overdue_tasks: number;
  high_priority_tasks: number;
}

export interface AdminDashboard {
  total_users: number;
  total_departments: number;
  total_teams: number;
  total_projects: number;
  total_tasks: number;
  total_clients: number;
}

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  profile: 'admin' | 'master' | 'user';
  active: boolean;
  created_at: string;
  department_id: number | null;
  department_name: string | null;
}

export interface AdminDepartment {
  id: number;
  name: string;
  nr_users: number;
}

export interface AdminTeam {
  id: number;
  name: string;
  created_at: string;
  created_by_name: string | null;
  nr_members: number;
}

export interface AdminProject {
  id: number;
  name: string;
  team_name: string;
  created_at: string;
}

export interface Department {
  id: number;
  name: string;
}

export interface colaboratorReport {
  user_id: number;
  username: string;
  nr_tasks: number;
  nr_closed_tasks: number;
  total_time: number;
}

export interface userProjectsDetails {
  id: number;
  name: string;
  description: string;
  team_id: number;
  team_name: string;
  members: User[];
  todo_tasks: number;
  done_tasks: number;
}

export interface projectForReport {
  id: number;
  name: string;
  team_name?: string;
}

export interface assigneesForReport {
  id: number;
  username: string;
  time: number;
}

export interface taskForReport {
  id: number;
  title: string;
  status: string;
  due_date: string | null;
  total_time: number;
  expected_time: number | null;
  assignees: assigneesForReport[];
}

export interface tasklistForReport {
  id: number;
  name: string;
  tasks: taskForReport[];
}

export interface project_report {
  project: projectForReport;
  task_lists: tasklistForReport[];
}

export interface todo_tasks {
  id: number;
  project_id: number | null; // null nas tarefas pessoais
  title: string;
  due_date: string;
}

export interface my_projects {
  project_id: number;
  project_name: string;
  team_name: string;
}

export interface Team {
  id: number;
  name: string;
  created_by: number;
  role: 'admin' | 'member';
  active_projects?: number;
}

export interface TeamModel {
  id: number;
  name: string;
}

export interface TeamStats {
  openTasks: number;
  overdueTasks: number;
  completedThisMonth: number;
  weekSeconds: number;
  monthSeconds: number;
  members: { id: number; username: string; weekSeconds: number; monthSeconds: number }[];
}

export interface TeamMember extends User {
  role: 'admin' | 'member';
}

export interface Project {
  id: number;
  team_id: number;
  name: string;
  description: string;
}

export interface TaskList {
  id: number;
  project_id: number;
  name: string;
  position: number;
}

export interface Task {
  id: number;
  task_list_id: number;
  parent_task_id: number | null;
  parent_title?: string | null;
  title: string;
  description: string;
  status: 'todo' | 'doing' | 'done';
  priority: 'low' | 'medium' | 'high';
  due_date: string | null;
  completed_at?: string | null;
  next_alert_date: string | null;
  alert_offset_days?: number | null;
  total_time?: number;
  expected_time?: number | null;
  subtask_count?: number;
  subtask_done_count?: number;
  assigneeIds: number[];
  subtasks?: Task[];
  comments?: Comment[];
  assignees: User[];
  recurrence?: RecurrenceRule | null;
  client_id?: number | null;
  docs_url?: string | null;
  dependencies?: TaskDependency[];
}

export type DependencyType = 'SS' | 'FS' | 'FF' | 'SF';

export interface TaskDependency {
  predecessor: number;
  successor: number;
  dependency_type: DependencyType;
  predecessor_title?: string;
  predecessor_status?: Task['status'];
}

export interface RecurrenceRule {
  id: number;
  task_id: number;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  weekday: string | null;
  day_of_month: number | null;
  month_of_year: number | null;
  start_date: string;
  end_date: string | null;
  active: boolean | number | string;
  rule_type: 'fixed_day' | 'business_day';
}

export interface Task_proj {
  id: number;
  team_id: number | null;
  project_id: number | null;
  task_list_name: string | null;
  project_name: string | null;
  task_list_id: number | null;
  parent_task_id: number | null;
  parent_title?: string | null;
  title: string;
  description: string;
  status: 'todo' | 'doing' | 'done';
  priority: 'low' | 'medium' | 'high';
  due_date: string | null;
  completed_at?: string | null;
  expected_time?: number | null;
  client_id?: number | null;
  assigneeIds: number[];
  subtasks?: Task[];
  comments?: Comment[];
  assignees: User[];
}

export interface Comment {
  id: number;
  task_id: number;
  user_id: number;
  content: string;
  user_name: string;
  created_at: string;
}

export interface TimeEntry {
  id: number;
  user_id: number;
  task_id: number | null;
  start: string;
  end: string | null;
  duration: number | null;
  edited?: boolean | number;
  task_title?: string;
  user_name?: string;
}

export interface ReportData {
  byUser: { id: number; name: string; total_seconds: number }[];
  byProject: { id: number; name: string; total_seconds: number }[];
  byTask: { id: number; title: string; total_seconds: number }[];
}

export interface ColaboratorReportDetails {
  title: string;
  id: number;
  status: string;
  project_name: string;
  task_list_name: string;
  user_id: string;
  task_id: string;
  start: string;
  end: string;
  duration: number;
  created_at: string;
}

export interface DepartmentMember {
  id: number;
  username: string;
  email: string;
  profile: 'admin' | 'user' | string;
  active: boolean;
}
// KAIZEN
export interface WorkPlanTask {
  id: number;
  title: string;
  status: 'todo' | 'doing' | 'done';
  due_date: string;
  project_id: number;
}

export interface WorkPlan {
  projects: { id: number; name: string }[];
  tasks: WorkPlanTask[];
}
