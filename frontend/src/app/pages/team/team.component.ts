import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Project, TeamMember, TeamStats } from '../../core/models';
import { HttpClient } from '@angular/common/http';

@Component({
  selector: 'app-team',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './team.component.html',
  styleUrl: './team.component.css',
})
export class TeamComponent implements OnInit {
  teamId = 0;
  teamName = '';
  isAdmin = false;
  members: TeamMember[] = [];
  projects: Project[] = [];
  memberEmail = '';
  memberRole = 'member';
  memberError = '';
  projectName = '';
  projectDesc = '';
  showMembers = false;
  showProjectForm = false;
  creatingProject = false;
  projectError = '';
  stats: TeamStats | null = null;
  period: 'week' | 'month' = 'week';

  constructor(
    private route: ActivatedRoute,
    private api: ApiService,
    private http: HttpClient,
    private auth: AuthService,
  ) {}

  ngOnInit() {
    this.teamId = +this.route.snapshot.paramMap.get('id')!;
    this.api.getTeams().subscribe((teams) => {
      const t = teams.find((x) => x.id === this.teamId);
      if (t) {
        this.teamName = t.name;
        this.isAdmin = t.role === 'admin';
      }
    });
    this.api.getTeamMembers(this.teamId).subscribe((m) => (this.members = m));
    this.api.getProjects(this.teamId).subscribe((p) => (this.projects = p));
    this.loadStats();
  }

  loadStats() {
    this.api.getTeamStats(this.teamId).subscribe((s) => (this.stats = s));
  }

  get memberHours() {
    const key = this.period === 'week' ? 'weekSeconds' : 'monthSeconds';
    const rows = (this.stats?.members ?? [])
      .map((m) => ({ id: m.id, username: m.username, seconds: m[key] }))
      .sort((a, b) => b.seconds - a.seconds);
    const max = Math.max(1, ...rows.map((r) => r.seconds));
    return rows.map((r) => ({ ...r, percent: (r.seconds / max) * 100 }));
  }

  formatHours(seconds: number) {
    const minutes = Math.floor(seconds / 60);
    return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
  }

  addMember() {
    this.memberError = '';
    this.api
      .addTeamMember(this.teamId, this.memberEmail, this.memberRole)
      .subscribe({
        next: (m) => {
          this.members = [...this.members, m];
          this.memberEmail = '';
          this.loadStats();
        },
        error: (err) => {
          this.memberError = err.error?.error || 'Erro';
        },
      });
  }

  removeMember(userId: number) {
    if (confirm('Tem a certeza que quer remover este membro?')) {
      this.api.removeTeamMember(this.teamId, userId).subscribe({
        next: () => {
          this.members = this.members.filter((m) => m.id !== userId);
          this.loadStats();
        },
      });
    }
  }

  openProjectForm() {
    this.projectName = '';
    this.projectDesc = '';
    this.projectError = '';
    this.showProjectForm = true;
  }

  closeProjectForm() {
    if (!this.creatingProject) this.showProjectForm = false;
  }

  /** A equipa tem de ter sempre pelo menos um admin */
  isLastAdmin(member: TeamMember) {
    return member.role === 'admin' && this.members.filter((m) => m.role === 'admin').length <= 1;
  }

  changeRole(member: TeamMember, select: HTMLSelectElement) {
    const role = select.value as TeamMember['role'];
    const isSelf = member.id === this.auth.currentUser()?.id;
    if (
      isSelf &&
      role !== 'admin' &&
      !confirm('Vai deixar de ser admin desta equipa. Quer continuar?')
    ) {
      select.value = member.role;
      return;
    }
    this.memberError = '';
    this.api.updateTeamMemberRole(this.teamId, member.id, role).subscribe({
      next: () => {
        this.members = this.members.map((m) => (m.id === member.id ? { ...m, role } : m));
        if (isSelf) {
          this.isAdmin = role === 'admin';
          this.loadStats();
        }
      },
      error: (err) => {
        select.value = member.role;
        this.memberError = err.error?.error || 'Erro';
      },
    });
  }

  createProject() {
    if (!this.projectName.trim() || this.creatingProject) return;
    this.creatingProject = true;
    this.projectError = '';
    const description = this.projectDesc.trim().slice(0, 50);
    this.api
      .createProject(this.teamId, this.projectName, description)
      .subscribe({
        next: (p) => {
          this.projects = [...this.projects, p];
          this.creatingProject = false;
          this.showProjectForm = false;
        },
        error: (err) => {
          this.projectError = err.error?.error || 'Erro';
          this.creatingProject = false;
        },
      });
  }

}
