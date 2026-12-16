import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { ApiService } from '../../core/api.service';
import { Project, Team } from '../../core/models';

@Component({
  selector: 'app-projects',
  imports: [FormsModule, RouterLink],
  templateUrl: './projects.component.html',
  styleUrl: './projects.component.css',
})
export class ProjectsComponent implements OnInit {
  projects: Project[] = [];
  username = '';
  adminTeams: Team[] = [];
  projectName = '';
  projectDesc = '';
  selectedTeamId: number | null = null;
  showForm = false;
  choosingTeam = false;
  creating = false;
  createError = '';

  constructor(
    private auth: AuthService,
    private apiService: ApiService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.apiService.getUserProjects().subscribe({
      next: (data) => {
        this.projects = data;
      },
    });
    // só os admins de uma equipa podem criar projetos nela
    this.apiService.getTeams().subscribe((teams) => {
      this.adminTeams = teams.filter((t) => t.role === 'admin');
    });
  }

  openForm(): void {
    this.projectName = '';
    this.projectDesc = '';
    this.createError = '';
    this.choosingTeam = false;
    this.showForm = true;
  }

  closeForm(): void {
    if (!this.creating) this.showForm = false;
  }

  openTeamChoice(): void {
    if (!this.projectName.trim()) return;
    this.createError = '';
    this.selectedTeamId = this.adminTeams.length === 1 ? this.adminTeams[0].id : null;
    this.choosingTeam = true;
  }

  createProject(): void {
    if (this.selectedTeamId === null || this.creating) return;
    this.creating = true;
    this.createError = '';
    this.apiService
      .createProject(this.selectedTeamId, this.projectName, this.projectDesc.trim().slice(0, 50))
      .subscribe({
        next: (project) => {
          this.projects = [...this.projects, project];
          this.creating = false;
          this.showForm = false;
        },
        error: (err) => {
          this.createError = err.error?.error || 'Erro';
          this.creating = false;
        },
      });
  }
}
