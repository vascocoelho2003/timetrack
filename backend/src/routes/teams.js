const express = require("express");
const { db } = require("../db");
const { authMiddleware } = require("../middleware/auth");
const { isTeamAdmin, isTeamMember } = require("../utils/permissions");

const router = express.Router();
router.use(authMiddleware);

function isSystemAdmin(req) {
  return req.user?.profile === "admin";
}

function canManageTeamMembers(req, teamId) {
  return isSystemAdmin(req) || isTeamAdmin(req.user.id, teamId);
}

function countTeamAdmins(teamId) {
  return db
    .prepare(
      "SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND role = 'admin'",
    )
    .get(teamId).n;
}

/**
 * @openapi
 * /api/teams:
 *   get:
 *     tags: [Teams]
 *     summary: Lista as equipas do utilizador
 *     description: Devolve as equipas às quais o utilizador autenticado pertence.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de equipas
 */
router.get("/", (req, res) => {
  const teams = db
    .prepare(
      `
    SELECT t.*, tm.role,
      (SELECT COUNT(*) FROM projects p WHERE p.team_id = t.id AND p.active NOT IN (0, 'FALSE')) AS active_projects
    FROM teams t
    JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ?
    ORDER BY t.name
  `,
    )
    .all(req.user.id);
  res.json(teams);
});

/**
 * @openapi
 * /api/teams:
 *   post:
 *     tags: [Teams]
 *     summary: Cria uma equipa
 *     description: Cria uma nova equipa e define o utilizador como administrador.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name:
 *                 type: string
 *     responses:
 *       201:
 *         description: Equipa criada com sucesso
 *       400:
 *         description: Nome inválido
 */
router.post("/", (req, res) => {
  const { name } = req.body;
  if (!name?.trim()) {
    return res.status(400).json({ error: "Nome da equipa é obrigatório" });
  }

  const insertTeam = db.prepare(
    "INSERT INTO teams (name, created_by) VALUES (?, ?)",
  );
  const insertMember = db.prepare(
    "INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?)",
  );

  const tx = db.transaction(() => {
    const result = insertTeam.run(name.trim(), req.user.id);
    const teamId = result.lastInsertRowid;
    insertMember.run(teamId, req.user.id, "admin");
    return db.prepare("SELECT * FROM teams WHERE id = ?").get(teamId);
  });

  const team = tx();
  res.status(201).json({ ...team, role: "admin" });
});

/**
 * @openapi
 * /api/teams/{teamId}/members:
 *   get:
 *     tags: [Teams]
 *     summary: Lista membros da equipa
 *     description: Devolve todos os membros de uma equipa.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: teamId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Lista de membros
 */
router.get("/:teamId/members", (req, res) => {
  const teamId = +req.params.teamId;
  if (!isTeamMember(req.user.id, teamId) && req.user.profile !== 'admin') {
    return res.status(403).json({ error: "Sem acesso à equipa" });
  }

  const members = db
    .prepare(
      `
    SELECT u.id, u.email, u.username, u.department_id, d.name AS department_name, tm.role
    FROM team_members tm
    JOIN users u ON u.id = tm.user_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE tm.team_id = ?
    ORDER BY d.name COLLATE NOCASE, u.username COLLATE NOCASE
  `,
    )
    .all(teamId);

  res.json(members);
});

/**
 * @openapi
 * /api/teams/{teamId}/members:
 *   post:
 *     tags: [Teams]
 *     summary: Adiciona membro à equipa
 *     description: Adiciona um utilizador a uma equipa, disponível apenas para administradores da equipa.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: teamId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *               role:
 *                 type: string
 *                 enum: [admin, member]
 *     responses:
 *       201:
 *         description: Membro adicionado
 */
router.post("/:teamId/members", (req, res) => {
  const teamId = +req.params.teamId;
  const { email, role = "member" } = req.body;

  if (!canManageTeamMembers(req, teamId)) {
    return res
      .status(403)
      .json({ error: "Apenas admins podem adicionar membros" });
  }
  if (!email?.trim()) {
    return res.status(400).json({ error: "Email é obrigatório" });
  }
  if (!["admin", "member"].includes(role)) {
    return res.status(400).json({ error: "Role inválida" });
  }

  const user = db
    .prepare("SELECT id, email, username, profile FROM users WHERE email = ?")
    .get(email.trim().toLowerCase());
  if (!user) {
    return res
      .status(404)
      .json({ error: "Utilizador não encontrado. Deve registar-se primeiro." });
  }
  if(user.profile==='admin'){
    return res.status(403).json({ error: "Utilizadores do tipo Admin não podem ser membros de uma equipa" });
  }

  const existing = db
    .prepare("SELECT * FROM team_members WHERE team_id = ? AND user_id = ?")
    .get(teamId, user.id);
  if (existing) {
    return res.status(409).json({ error: "Utilizador já pertence à equipa" });
  }

  db.prepare(
    "INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?)",
  ).run(teamId, user.id, role);

  res.status(201).json({ ...user, role });
});

/**
 * @openapi
 * /api/teams/{teamId}/members/{userId}:
 *   delete:
 *     tags: [Teams]
 *     summary: Remove membro da equipa
 *     description: Remove um utilizador da equipa, disponível apenas para administradores.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: teamId
 *         required: true
 *         schema:
 *           type: integer
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       204:
 *         description: Membro removido com sucesso
 */
router.delete("/:teamId/members/:userId", (req, res) => {
  const teamId = +req.params.teamId;
  const userId = +req.params.userId;

  if (!canManageTeamMembers(req, teamId)) {
    return res
      .status(403)
      .json({ error: "Apenas admins podem remover membros" });
  }
  if (userId === req.user.id && !isSystemAdmin(req)) {
    return res.status(400).json({ error: "Não pode remover-se a si próprio" });
  }

  const member = db
    .prepare(
      "SELECT role FROM team_members WHERE team_id = ? AND user_id = ?",
    )
    .get(teamId, userId);
  if (!member) {
    return res.status(404).json({ error: "Membro não encontrado" });
  }
  if (member.role === "admin" && countTeamAdmins(teamId) <= 1) {
    return res
      .status(400)
      .json({ error: "A equipa tem de ter pelo menos um administrador" });
  }

  db.prepare("DELETE FROM team_members WHERE team_id = ? AND user_id = ?").run(
    teamId,
    userId,
  );
  res.status(204).send();
});

/**
 * @openapi
 * /api/teams/{teamId}/members/{userId}:
 *   put:
 *     tags: [Teams]
 *     summary: Atualizar o role de um membro da equipa
 *     description: Atualizar o role de um membro da equipa, disponível para administradores da equipa ou do sistema.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: teamId
 *         required: true
 *         schema:
 *           type: integer
 *       - in: path
 *         name: userId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [role]
 *             properties:
 *               role:
 *                 type: string
 *                 enum: [admin, member]
 *     responses:
 *       200:
 *         description: Role atualizado
 *       400:
 *         description: Dados inválidos
 *       403:
 *         description: Sem permissão
 *       404:
 *         description: Membro não encontrado
 */
router.put("/:teamId/members/:userId", (req, res) => {
  const teamId = +req.params.teamId;
  const userId = +req.params.userId;
  const role = req.body.role;

  if (!canManageTeamMembers(req, teamId)) {
    return res
      .status(403)
      .json({ error: "Apenas admins podem alterar o role dos membros" });
  }
  if (!["admin", "member"].includes(role)) {
    return res.status(400).json({ error: "Role inválida" });
  }

  const member = db
    .prepare(
      "SELECT role FROM team_members WHERE team_id = ? AND user_id = ?",
    )
    .get(teamId, userId);
  if (!member) {
    return res.status(404).json({ error: "Membro não encontrado" });
  }
  if (
    member.role === "admin" &&
    role !== "admin" &&
    countTeamAdmins(teamId) <= 1
  ) {
    return res
      .status(400)
      .json({ error: "A equipa tem de ter pelo menos um administrador" });
  }

  db.prepare(
    "UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?",
  ).run(role, teamId, userId);

  const updated = db
    .prepare(
      `
    SELECT u.id, u.email, u.username, u.department_id, d.name AS department_name, tm.role
    FROM team_members tm
    JOIN users u ON u.id = tm.user_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE tm.team_id = ? AND tm.user_id = ?
  `,
    )
    .get(teamId, userId);

  return res.status(200).json(updated);
});

/**
 * @openapi
 * /api/teams/{teamId}:
 *   delete:
 *     tags: [Teams]
 *     summary: Elimina uma equipa
 *     description: Remove uma equipa, disponível apenas para administradores.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: teamId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       204:
 *         description: Equipa eliminada com sucesso
 */
router.delete("/:teamId", (req, res) => {
  const teamId = +req.params.teamId;
  const team = db.prepare("SELECT * FROM teams WHERE id = ?").get(teamId);
  if (!team) return res.status(404).json({ error: "Equipa não encontrada" });
  if (!isTeamAdmin(req.user.id, teamId)) {
    return res
      .status(403)
      .json({ error: "Apenas admins podem eliminar equipas" });
  }

  const { n: activeProjects } = db
    .prepare(
      "SELECT COUNT(*) AS n FROM projects WHERE team_id = ? AND active NOT IN (0, 'FALSE')",
    )
    .get(teamId);
  if (activeProjects > 0) {
    return res.status(409).json({
      error: "Não é possível eliminar uma equipa com projetos ativos",
    });
  }

  db.prepare("DELETE FROM teams WHERE id = ?").run(teamId);
  res.status(204).send();
});

/**
 * @openapi
 * /api/teams/{teamId}/stats:
 *   get:
 *     tags: [Teams]
 *     summary: Resumo da equipa e horas por membro
 *     description: Admins da equipa veem as horas de todos os membros; os restantes veem só as próprias.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: teamId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Estatísticas da equipa
 *       403:
 *         description: Sem acesso à equipa
 */
router.get("/:teamId/stats", (req, res) => {
  const teamId = +req.params.teamId;
  if (!isTeamMember(req.user.id, teamId)) {
    return res.status(403).json({ error: "Sem acesso a esta equipa" });
  }

  // semana a começar à segunda-feira, na hora local do servidor
  const now = new Date();
  const weekStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - ((now.getDay() + 6) % 7),
  ).toISOString();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

  // as subtarefas podem não ter lista própria, herdam a da tarefa principal
  const teamTasks = `
    WITH team_tasks AS (
      SELECT t.id, t.status, t.due_date, t.completed_at,
             (p.active = 'TRUE' AND tl.active = 'TRUE') AS visible
      FROM tasks t
      LEFT JOIN tasks parent ON parent.id = t.parent_task_id
      JOIN task_lists tl ON tl.id = COALESCE(t.task_list_id, parent.task_list_id)
      JOIN projects p ON p.id = tl.project_id
      WHERE p.team_id = @teamId
    )`;

  const tasks = db
    .prepare(
      `${teamTasks}
      SELECT
        COALESCE(SUM(status <> 'done'), 0) AS openTasks,
        COALESCE(SUM(status <> 'done' AND date(due_date) < date('now', 'localtime')), 0) AS overdueTasks,
        COALESCE(SUM(status = 'done' AND datetime(completed_at) >= datetime(@monthStart)), 0) AS completedThisMonth
      FROM team_tasks
      WHERE visible`,
    )
    .get({ teamId, monthStart });

  // o tempo já gasto conta mesmo que o projeto ou a lista estejam inativos
  const hours = db
    .prepare(
      `${teamTasks}
      SELECT te.user_id AS userId,
        COALESCE(SUM(CASE WHEN datetime(te.start) >= datetime(@weekStart) THEN te.duration END), 0) AS weekSeconds,
        COALESCE(SUM(CASE WHEN datetime(te.start) >= datetime(@monthStart) THEN te.duration END), 0) AS monthSeconds
      FROM time_entries te
      JOIN team_tasks tt ON tt.id = te.task_id
      WHERE te.end IS NOT NULL
      GROUP BY te.user_id`,
    )
    .all({ teamId, weekStart, monthStart });

  const seesEveryone = isTeamAdmin(req.user.id, teamId);
  const members = db
    .prepare(
      `SELECT u.id, u.username FROM team_members tm
       JOIN users u ON u.id = tm.user_id
       WHERE tm.team_id = ?`,
    )
    .all(teamId)
    .filter((u) => seesEveryone || u.id === req.user.id)
    .map((u) => {
      const h = hours.find((x) => x.userId === u.id);
      return {
        ...u,
        weekSeconds: h?.weekSeconds || 0,
        monthSeconds: h?.monthSeconds || 0,
      };
    });

  res.json({
    ...tasks,
    weekSeconds: hours.reduce((sum, h) => sum + h.weekSeconds, 0),
    monthSeconds: hours.reduce((sum, h) => sum + h.monthSeconds, 0),
    members,
  });
});

router.get("/:teamId", (req, res) => {
  const teamId = +req.params.teamId;
  const team = db.prepare(`SELECT id, name FROM teams WHERE id = ?`).get(teamId);
  if (!team) return res.status(404).json({ error: "Equipa não encontrada" });
  res.json(team);
});

module.exports = router;
