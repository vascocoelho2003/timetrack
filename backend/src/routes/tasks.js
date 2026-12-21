const express = require("express");
const { db } = require("../db");
const { authMiddleware } = require("../middleware/auth");
const {
  createRecurrency,
  recurrenceRuleExists,
  getRecurrency,
} = require("../controllers/recurrency_controller");
const { parseDocsUrl } = require("../utils/url");
const { checkDependencies } = require("../utils/dependenciesRules");
const {
  isTeamAdmin,
  isTeamMember,
  canViewTask,
  getTaskWithContext,
  attachAssignees,
  isTaskAssignee,
  isPersonalTaskOwner,
} = require("../utils/permissions");

const { parseAlertOffset, computeAlertDate } = require("../utils/diffDates");
const { taskHasRegisteredTime } = require("../utils/taskTime");
const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/**
 * Obtém o dia da semana (nome em inglês, como guardado na regra) de uma data
 * @param {*} dateValue data no formato YYYY-MM-DD ou ISO
 * @returns
 */
function weekdayFromDate(dateValue) {
  const [y, m, d] = String(dateValue).slice(0, 10).split("-").map(Number);
  return WEEKDAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

const router = express.Router();
router.use(authMiddleware);

/**
 * Atribui uma tarefa a um utilizador
 */
function setAssignees(taskId, assigneeIds) {
  db.prepare("DELETE FROM task_assignees WHERE task_id = ?").run(taskId);
  const insert = db.prepare(
    "INSERT INTO task_assignees (task_id, user_id) VALUES (?, ?)",
  );
  for (const uid of assigneeIds || []) {
    insert.run(taskId, uid);
  }
}

function getSubtasks(parentId) {
  const rows = db
    .prepare(
      "SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY created_at",
    )
    .all(parentId);
  return attachAssignees(rows);
}

function getParentSummary(parentId) {
  if (!parentId) return null;
  return db
    .prepare("SELECT id, title, status FROM tasks WHERE id = ?")
    .get(parentId);
}

function parseExpectedTime(value) {
  if (value === undefined) return { omitted: true };
  if (value === null || value === "") return { seconds: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n) {
    return {
      error: "O tempo esperado tem de ser um número inteiro de segundos",
    };
  }
  return { seconds: n };
}

function stopActiveTimersForTask(taskId) {
  const now = new Date().toISOString();
  const actives = db
    .prepare(
      "SELECT id, start FROM time_entries WHERE task_id = ? AND end IS NULL",
    )
    .all(taskId);
  const update = db.prepare(
    "UPDATE time_entries SET end = ?, duration = ? WHERE id = ?",
  );
  for (const entry of actives) {
    const duration = Math.max(
      0,
      Math.floor(
        (new Date(now).getTime() - new Date(entry.start).getTime()) / 1000,
      ),
    );
    update.run(now, duration, entry.id);
  }
}

function syncCompletedAt(taskId, previousStatus, nextStatus) {
  if (!nextStatus || nextStatus === previousStatus) return;
  if (nextStatus === "done") {
    db.prepare(
      "UPDATE tasks SET completed_at = datetime('now') WHERE id = ?",
    ).run(taskId);
  } else if (previousStatus === "done") {
    db.prepare("UPDATE tasks SET completed_at = NULL WHERE id = ?").run(taskId);
  }
}

const DEPENDENCY_TYPES = ["SS", "FS", "FF", "SF"];

/**
 * Obtém as dependências da tarefa
 * @param {*} taskId
 * @returns
 */
function getTaskDependencies(taskId) {
  return db
    .prepare(
      `
    SELECT d.predecessor, d.successor, d.dependency_type,
           t.title AS predecessor_title, t.status AS predecessor_status
    FROM dependencies d
    JOIN tasks t ON t.id = d.predecessor
    WHERE d.successor = ?
  `,
    )
    .all(taskId);
}

/**
 * @openapi
 * /api/tasks:
 *   get:
 *     tags: [Tasks]
 *     summary: Obter as tarefas do utilizador
 *     description: Obter as tarefas do utilizador.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Tarefas retornadas com sucesso
 *       401:
 *         description: Token inválido ou ausente
 *       500:
 *         description: Erro ao obter tarefas
 */
router.get("/", (req, res) => {
  const user_id = req.user.id;
  tasks = db
    .prepare(
      `SELECT
    t.*, tl.name as task_list_name,
    p.id AS project_id,
    p.name AS project_name,
    p.team_id AS team_id,
    parent.title AS parent_title
    FROM tasks t
    JOIN task_assignees ta ON ta.task_id = t.id
    LEFT JOIN task_lists tl ON tl.id = t.task_list_id
    LEFT JOIN projects p ON p.id = tl.project_id
    LEFT JOIN tasks parent ON parent.id = t.parent_task_id
    WHERE ta.user_id = ? ORDER BY t.created_at DESC`,
    )
    .all(user_id);
  return res.status(200).json(tasks);
});

/**
 * @openapi
 * /api/tasks:
 *   post:
 *     tags: [Tasks]
 *     summary: Cria uma tarefa
 *     description: Cria uma tarefa numa lista e associa assignees quando fornecidos.
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title]
 *             properties:
 *               taskListId:
 *                 type: integer
 *               title:
 *                 type: string
 *               description:
 *                 type: string
 *               status:
 *                 type: string
 *               priority:
 *                 type: string
 *               dueDate:
 *                 type: string
 *                 format: date-time
 *               assigneeIds:
 *                 type: array
 *                 items:
 *                   type: integer
 *     responses:
 *       201:
 *         description: Tarefa criada com sucesso
 */
router.post("/", (req, res) => {
  const {
    taskListId = null,
    title,
    description = "",
    status = "todo",
    priority = "medium",
    assigneeIds = [],
    parentTaskId = null,
    docs_url = "",
    expectedTime,
  } = req.body;

  let { dueDate = null } = req.body;
  const parsedAlert = parseAlertOffset(req.body.alertOffsetDays);

  created_by_user = req.user.id;

  if (!title?.trim()) {
    return res.status(400).json({ error: "O título é obrigatório" });
  }

  const parsedDocsUrl = parseDocsUrl(docs_url);
  if (!parsedDocsUrl.ok) {
    return res
      .status(400)
      .json({
        error:
          "O campo Docs tem de ser um URL válido (ex: https://exemplo.com)",
      });
  }

  let resolvedListId = taskListId || null;
  let resolvedParentId = null;
  if (parentTaskId != null && parentTaskId !== "") {
    const parentId = +parentTaskId;
    if (!Number.isInteger(parentId) || parentId <= 0) {
      return res.status(400).json({ error: "Tarefa principal inválida" });
    }
    const parent = db.prepare("SELECT * FROM tasks WHERE id = ?").get(parentId);
    if (!parent) {
      return res.status(404).json({ error: "Tarefa principal não encontrada" });
    }
    if (parent.parent_task_id) {
      return res
        .status(400)
        .json({ error: "Só é permitido um nível de subtarefas" });
    }
    if (!canViewTask(req.user.id, parentId)) {
      return res.status(403).json({ error: "Sem acesso à tarefa principal" });
    }
    resolvedParentId = parentId;
    resolvedListId = parent.task_list_id || null;
  }

  let list = null;
  if (resolvedListId) {
    list = db
      .prepare(
        "SELECT tl.*, p.team_id FROM task_lists tl JOIN projects p ON p.id = tl.project_id WHERE tl.id = ?",
      )
      .get(resolvedListId);
    if (!list) return res.status(404).json({ error: "Lista não encontrada" });
    if (!isTeamMember(req.user.id, list.team_id)) {
      return res.status(403).json({ error: "Sem acesso a este projeto" });
    }
  }

  const assigneeIdsFinal =
    Array.isArray(assigneeIds) && assigneeIds.length
      ? assigneeIds
      : [req.user.id];
  if (!parsedAlert.ok) {
    return res
      .status(400)
      .json({ error: "Os dias de alerta têm de ser um número inteiro >= 0" });
  }
  if (parsedAlert.value != null && !dueDate) {
    return res
      .status(400)
      .json({ error: "Defina um prazo para poder definir um alerta" });
  }
  const alert_offset_days = parsedAlert.value;
  const alertDate = computeAlertDate(dueDate, alert_offset_days);

  let expectedSeconds = null;
  if (!resolvedParentId) {
    const parsedExpected = parseExpectedTime(expectedTime);
    if (parsedExpected.error) {
      return res.status(400).json({ error: parsedExpected.error });
    }
    if (!parsedExpected.omitted) expectedSeconds = parsedExpected.seconds;
  }

  const result = db
    .prepare(
      `
    INSERT INTO tasks (task_list_id, parent_task_id, title, description, status, priority, due_date, created_by_user_id, next_alert_date, docs_url,alert_offset_days, expected_time)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      resolvedListId || null,
      resolvedParentId,
      title.trim(),
      description.trim(),
      status,
      priority,
      dueDate,
      created_by_user,
      alertDate,
      parsedDocsUrl.url,
      alert_offset_days,
      expectedSeconds,
    );

  const taskId = result.lastInsertRowid;
  setAssignees(taskId, assigneeIdsFinal);
  syncCompletedAt(taskId, "todo", status);

  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
  res.status(201).json({ ...task, assigneeIds: assigneeIdsFinal });
});

/**
 * @openapi
 * /api/tasks/my_tasks:
 *   get:
 *     tags: [Tasks]
 *     summary: Obter as tarefas do utiilizador logado
 *     description: Obter as tarefas do utiilizador logado.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Tarefas retornadas com sucesso
 *       401:
 *         description: Token inválido ou ausente
 *       500:
 *         description: Erro ao obter tarefas
 */
router.get("/my_tasks", (req, res) => {
  const tasks = db
    .prepare(
      `
    SELECT
        t.id,
        t.title,
        t.description,
        t.status,
        t.priority,
        t.due_date,
        t.created_at,
        t.completed_at,
        t.parent_task_id,

        tl.id AS task_list_id,
        tl.name AS task_list_name,

        p.id AS project_id,
        p.name AS project_name,

        te.id AS team_id,
        te.name AS team_name
    FROM task_assignees ta
    JOIN tasks t
        ON t.id = ta.task_id
    LEFT JOIN task_lists tl
        ON tl.id = t.task_list_id
    LEFT JOIN projects p
        ON p.id = tl.project_id
    LEFT JOIN teams te
        ON te.id = p.team_id
    WHERE ta.user_id = ?
    ORDER BY
        CASE t.priority
            WHEN 'high' THEN 1
            WHEN 'medium' THEN 2
            WHEN 'low' THEN 3
        END,
        t.due_date ASC,
        t.created_at DESC;
`,
    )
    .all(req.user.id);

  return res.status(200).json(tasks);
});

/**
 * @openapi
 * /api/tasks/{taskId}:
 *   get:
 *     tags: [Tasks]
 *     summary: Detalhes de uma tarefa
 *     description: Devolve os detalhes de uma tarefa, incluindo subtarefas, comentários e assignees.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Tarefa encontrada
 */
router.get("/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  if (!canViewTask(req.user.id, taskId)) {
    return res.status(403).json({ error: "Sem acesso à tarefa" });
  }

  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
  const assigneeIds = db
    .prepare("SELECT user_id FROM task_assignees WHERE task_id = ?")
    .all(taskId)
    .map((r) => r.user_id);

  const parent = getParentSummary(task.parent_task_id);
  const subtasks = task.parent_task_id ? [] : getSubtasks(taskId);

  const comments = db
    .prepare(
      `
    SELECT c.*, u.username as user_name
    FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.task_id = ? ORDER BY c.created_at
  `,
    )
    .all(taskId);

  res.json({
    ...task,
    assigneeIds,
    parent_title: parent?.title || null,
    recurrence: getRecurrency(taskId) || null,
    subtasks,
    comments,
    dependencies: getTaskDependencies(taskId),
  });
});

/**
 * @openapi
 * /api/tasks/recurrenceexists/:taskId:
 *   get:
 *     tags: [Tasks]
 *     summary: Verificar se uma tarefa tem uma regra de recorrência
 *     description: Verificar se uma tarefa tem uma regra de recorrência.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Regra de recorrência encontrada
 *       401:
 *         description: Token inválido ou ausente
 *       404:
 *         description: Regra de recorrência não encontrada
 *       500:
 *         description: Erro ao verificar a regra de recorrência
 */
router.get("/recurrenceexists/:taskId/", (req, res) => {
  const taskId = +req.params.taskId;
  const exists = recurrenceRuleExists(taskId);
  return res.status(200).json({ exists });
});

/**
 * @openapi
 * /api/tasks/{taskId}:
 *   put:
 *     tags: [Tasks]
 *     summary: Atualiza uma tarefa
 *     description: Atualiza uma tarefa. Administradores podem editar tudo; outros utilizadores só podem alterar o estado.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *               description:
 *                 type: string
 *               status:
 *                 type: string
 *               priority:
 *                 type: string
 *               dueDate:
 *                 type: string
 *                 format: date-time
 *               assigneeIds:
 *                 type: array
 *                 items:
 *                   type: integer
 *     responses:
 *       200:
 *         description: Tarefa atualizada
 */
router.put("/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const ctx = getTaskWithContext(taskId);
  if (!ctx) return res.status(404).json({ error: "Tarefa não encontrada" });

  const personalOwner = isPersonalTaskOwner(req.user.id, ctx);
  const admin = ctx.team_id
    ? isTeamAdmin(req.user.id, ctx.team_id)
    : personalOwner;
  const assignee = isTaskAssignee(req.user.id, taskId);

  if (!admin && !assignee) {
    return res
      .status(403)
      .json({ error: "Apenas o utilizador atribuído pode alterar o estado" });
  }

  const {
    title,
    description,
    status: statusBody,
    priority,
    dueDate,
    assigneeIds,
    clientId,
    alertOffsetDays,
    docs_url,
    taskListId,
    expectedTime,
  } = req.body;
  let status = statusBody;

  let parsedDocsUrl = null;
  if (docs_url !== undefined) {
    parsedDocsUrl = parseDocsUrl(docs_url);
    if (!parsedDocsUrl.ok) {
      return res
        .status(400)
        .json({
          error:
            "O campo Docs tem de ser um URL válido (ex: https://exemplo.com)",
        });
    }
  }

  const parsedAlertOffset = parseAlertOffset(alertOffsetDays);
  if (!parsedAlertOffset.ok) {
    return res
      .status(400)
      .json({ error: "Os dias de alerta têm de ser um número inteiro >= 0" });
  }
  if (
    alertOffsetDays !== undefined &&
    parsedAlertOffset.value != null &&
    !(dueDate || ctx.due_date)
  ) {
    return res
      .status(400)
      .json({ error: "Defina um prazo para poder definir um alerta" });
  }

  const parsedExpected = parseExpectedTime(expectedTime);
  if (parsedExpected.error) {
    return res.status(400).json({ error: parsedExpected.error });
  }
  if (!parsedExpected.omitted && ctx.parent_task_id) {
    return res.status(400).json({
      error: "Só as tarefas principais podem ter tempo esperado",
    });
  }

  if (taskListId !== undefined && taskListId !== null && !ctx.parent_task_id) {
    const targetListId = +taskListId;
    if (!Number.isInteger(targetListId) || targetListId <= 0) {
      return res.status(400).json({ error: "Lista inválida" });
    }
    if (Number(ctx.task_list_id) !== targetListId) {
      if (ctx.team_id && !isTeamMember(req.user.id, ctx.team_id) && !admin) {
        return res.status(403).json({ error: "Sem acesso para mover esta tarefa" });
      }
      const targetList = db
        .prepare(
          `
        SELECT tl.id, tl.project_id
        FROM task_lists tl
        WHERE tl.id = ?
      `,
        )
        .get(targetListId);
      if (!targetList) {
        return res.status(404).json({ error: "Lista não encontrada" });
      }
      if (Number(targetList.project_id) !== Number(ctx.project_id)) {
        return res
          .status(400)
          .json({ error: "A lista não pertence a este projeto" });
      }
      db.prepare("UPDATE tasks SET task_list_id = ? WHERE id = ?").run(
        targetListId,
        taskId,
      );
      db.prepare(
        "UPDATE tasks SET task_list_id = ? WHERE parent_task_id = ?",
      ).run(targetListId, taskId);
    }
  }

  let skipDependencyCheck = false;
  if (status === "todo" && taskHasRegisteredTime(taskId)) {
    if (ctx.status !== "todo") {
      return res.status(400).json({
        error:
          "Não é possível colocar em Por Fazer uma tarefa com tempo registado",
      });
    }
    status = "doing";
    skipDependencyCheck = true;
  }

  if (status && status !== ctx.status && !skipDependencyCheck) {
    const dependenciesStatus = checkDependencies(taskId, status);
    if (!dependenciesStatus.ok) {
      return res.status(400).json({
        error: dependenciesStatus.error,
        blockingDependency: dependenciesStatus.blocking,
      });
    }
  }

  if (admin) {
    db.prepare(
      `
      UPDATE tasks SET
        title = COALESCE(?, title),
        description = COALESCE(?, description),
        status = COALESCE(?, status),
        priority = COALESCE(?, priority),
        due_date = COALESCE(?, due_date),
        client_id = COALESCE(?, client_id),
        docs_url = COALESCE(?, docs_url)
      WHERE id = ?
    `,
    ).run(
      title?.trim() ?? null,
      description !== undefined
        ? description !== null
          ? description.trim()
          : null
        : null,
      status ?? null,
      priority ?? null,
      dueDate !== undefined ? dueDate : null,
      clientId !== undefined ? clientId : null,
      parsedDocsUrl ? (parsedDocsUrl.url ?? "") : null,
      taskId,
    );
    if (assigneeIds !== undefined) setAssignees(taskId, assigneeIds);
    const effectiveDue = dueDate || ctx.due_date;
    let effectiveOffset =
      ctx.next_alert_date != null ? ctx.alert_offset_days : null;
    if (alertOffsetDays !== undefined) effectiveOffset = parsedAlertOffset.value;
    const newAlertDate = computeAlertDate(effectiveDue, effectiveOffset);
    if (
      alertOffsetDays !== undefined ||
      (dueDate && ctx.next_alert_date != null)
    ) {
      db.prepare(
        `UPDATE tasks SET next_alert_date = ?, alert_offset_days = ?,
           near_due_email_sent = CASE WHEN COALESCE(next_alert_date, '') != COALESCE(?, '') THEN 0 ELSE near_due_email_sent END
         WHERE id = ?`,
      ).run(newAlertDate, effectiveOffset ?? 0, newAlertDate, taskId);
    }
    const recurrence = getRecurrency(taskId);
    if (dueDate && recurrence?.frequency === "weekly") {
      db.prepare(
        "UPDATE recurrence_rules SET weekday = ? WHERE task_id = ?",
      ).run(weekdayFromDate(dueDate), taskId);
    }
    if (
      dueDate &&
      (recurrence?.frequency === "monthly" ||
        recurrence?.frequency === "yearly")
    ) {
      const [, month, day] = String(dueDate)
        .slice(0, 10)
        .split("-")
        .map(Number);
      db.prepare(
        `
        UPDATE recurrence_rules
        SET day_of_month = ?, month_of_year = CASE WHEN frequency = 'yearly' THEN ? ELSE month_of_year END
        WHERE task_id = ?
      `,
      ).run(day, month, taskId);
    }
    if (status === "done" && recurrenceRuleExists(taskId)) {
      createRecurrency(taskId, req.user.id);
    }
  } else {
    db.prepare(
      `
      UPDATE tasks SET
        status = COALESCE(?, status),
        client_id = COALESCE(?, client_id),
        docs_url = COALESCE(?, docs_url)
      WHERE id = ?
    `,
    ).run(
      status ?? null,
      clientId !== undefined ? clientId : null,
      parsedDocsUrl ? (parsedDocsUrl.url ?? "") : null,
      taskId,
    );
    if (status === "done" && recurrenceRuleExists(taskId) === true) {
      createRecurrency(taskId, req.user.id);
    }
  }

  if (admin && !parsedExpected.omitted) {
    db.prepare("UPDATE tasks SET expected_time = ? WHERE id = ?").run(
      parsedExpected.seconds,
      taskId,
    );
  }

  syncCompletedAt(taskId, ctx.status, status);
  if (status === "done") stopActiveTimersForTask(taskId);

  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
  const ids = db
    .prepare("SELECT user_id FROM task_assignees WHERE task_id = ?")
    .all(taskId)
    .map((r) => r.user_id);
  res.json({ ...task, assigneeIds: ids });
});

/**
 * @openapi
 * /api/tasks/{taskId}/dependencies:
 *   get:
 *     tags: [Tasks]
 *     summary: Obter as dependencias da tarefa com o ID enviado por parâmetro
 *     description: Obter as dependencias da tarefa com o ID enviado por parâmetro.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dependências encontradas
 *       401:
 *         description: Token inválido ou ausente
 *       403:
 *         description: Sem acesso à tarefa
 *       404:
 *         description: Tarefa não encontrada
 *       500:
 *         description: Erro ao obter as dependências
 */
router.get("/:taskId/dependencies", (req, res) => {
  const taskId = +req.params.taskId;
  if (!canViewTask(req.user.id, taskId)) {
    return res.status(403).json({ error: "Sem acesso à tarefa" });
  }
  res.json(getTaskDependencies(taskId));
});

/**
 * @openapi
 * /api/tasks/create_dependency/:taskId:
 *   post:
 *     tags: [Tasks]
 *     summary: Cria uma dependência para a tarefa com o id enviado por parâmetro
 *     description: Cria uma dependência para a tarefa com o id enviado por parâmetro.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dependência criada
 *       401:
 *         description: Token inválido ou ausente
 *       403:
 *         description: Sem acesso à tarefa
 *       404:
 *         description: Tarefa não encontrada
 *       409:
 *         description: Dependência já existe
 *       500:
 *         description: Erro ao criar a dependência
 */
router.post("/create_dependency/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const predecessor = +req.body.predecessor;
  const dependency_type = String(
    req.body.dependency_type || "FF",
  ).toUpperCase();

  const ctx = getTaskWithContext(taskId);
  if (!ctx) return res.status(404).json({ error: "Tarefa não encontrada" });
  const personalOwner = isPersonalTaskOwner(req.user.id, ctx);
  const admin = ctx.team_id
    ? isTeamAdmin(req.user.id, ctx.team_id)
    : personalOwner;
  if (!admin) {
    return res
      .status(403)
      .json({ error: "Apenas administradores podem gerir dependências" });
  }
  if (!predecessor || !DEPENDENCY_TYPES.includes(dependency_type)) {
    return res
      .status(400)
      .json({ error: "Predecessora e tipo de dependência são obrigatórios" });
  }
  if (predecessor === taskId) {
    return res
      .status(400)
      .json({ error: "Uma tarefa não pode depender de si própria" });
  }

  const pred = db
    .prepare("SELECT id, title, status FROM tasks WHERE id = ?")
    .get(predecessor);
  if (!pred)
    return res
      .status(404)
      .json({ error: "Tarefa predecessora não encontrada" });

  try {
    db.prepare(
      `INSERT INTO dependencies (predecessor, successor, dependency_type) VALUES (?, ?, ?)`,
    ).run(predecessor, taskId, dependency_type);
  } catch {
    return res.status(409).json({ error: "Esta dependência já existe" });
  }

  return res.status(200).json({
    predecessor,
    successor: taskId,
    dependency_type,
    predecessor_title: pred.title,
    predecessor_status: pred.status,
  });
});

/**
 * @openapi
 * /api/tasks/update_dependency/:taskId:
 *   put:
 *     tags: [Tasks]
 *     summary: Atualiza a dependência da tarefa com o id enviado por parâmetro
 *     description: Atualiza a dependência da tarefa com o id enviado por parâmetro.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dependência atualizada
 *       401:
 *         description: Token inválido ou ausente
 *       403:
 *         description: Sem acesso à tarefa
 *       404:
 *         description: Tarefa não encontrada
 *       409:
 *         description: Dependência não encontrada
 *       500:
 *         description: Erro ao atualizar a dependência
 */
router.put("/update_dependency/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const predecessor = +req.body.predecessor;
  const dependency_type = req.body.dependency_type
    ? String(req.body.dependency_type).toUpperCase()
    : null;

  const ctx = getTaskWithContext(taskId);
  if (!ctx) return res.status(404).json({ error: "Tarefa não encontrada" });
  const personalOwner = isPersonalTaskOwner(req.user.id, ctx);
  const admin = ctx.team_id
    ? isTeamAdmin(req.user.id, ctx.team_id)
    : personalOwner;
  if (!admin) {
    return res
      .status(403)
      .json({ error: "Apenas administradores podem gerir dependências" });
  }
  if (!predecessor) {
    return res.status(400).json({ error: "Predecessora é obrigatória" });
  }
  if (dependency_type && !DEPENDENCY_TYPES.includes(dependency_type)) {
    return res.status(400).json({ error: "Tipo de dependência inválido" });
  }

  const result = db
    .prepare(
      `UPDATE dependencies SET dependency_type = COALESCE(?, dependency_type) WHERE predecessor = ? AND successor = ?`,
    )
    .run(dependency_type, predecessor, taskId);

  if (result.changes === 0) {
    return res.status(404).json({ error: "Dependência não encontrada" });
  }

  const dep = getTaskDependencies(taskId).find(
    (d) => d.predecessor === predecessor,
  );
  return res.status(200).json(dep);
});

/**
 * @openapi
 * /api/tasks/{taskId}:
 *   delete:
 *     tags: [Tasks]
 *     summary: Elimina uma tarefa
 *     description: Remove uma tarefa, disponível apenas para administradores.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       204:
 *         description: Tarefa eliminada com sucesso
 */
router.delete("/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const ctx = getTaskWithContext(taskId);
  if (!ctx) return res.status(404).json({ error: "Tarefa não encontrada" });
  const canDelete = ctx.team_id
    ? isTeamAdmin(req.user.id, ctx.team_id)
    : isPersonalTaskOwner(req.user.id, ctx);
  if (!canDelete) {
    return res
      .status(403)
      .json({ error: "Apenas admins podem eliminar tarefas" });
  }

  db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
  res.status(204).send();
});

/**
 * @openapi
 * /api/tasks/{taskId}/comments:
 *   post:
 *     tags: [Tasks]
 *     summary: Adiciona comentário a uma tarefa
 *     description: Cria um comentário numa tarefa.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [content]
 *             properties:
 *               content:
 *                 type: string
 *     responses:
 *       201:
 *         description: Comentário criado com sucesso
 */
router.post("/:taskId/comments", (req, res) => {
  const taskId = +req.params.taskId;
  const { content } = req.body;

  if (!canViewTask(req.user.id, taskId)) {
    return res.status(403).json({ error: "Sem acesso" });
  }
  if (!content?.trim()) {
    return res.status(400).json({ error: "Comentário vazio" });
  }

  const result = db
    .prepare(
      "INSERT INTO comments (task_id, user_id, content) VALUES (?, ?, ?)",
    )
    .run(taskId, req.user.id, content.trim());

  const comment = db
    .prepare(
      `
    SELECT c.*, u.username as user_name FROM comments c
    JOIN users u ON u.id = c.user_id WHERE c.id = ?
  `,
    )
    .get(result.lastInsertRowid);

  res.status(201).json(comment);
});

/**
 * @openapi
 * /api/tasks/{taskId}/comments/{commentId}:
 *   delete:
 *     tags: [Tasks]
 *     summary: Remove comentário
 *     description: Remove um comentário, disponível apenas para o autor.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: integer
 *       - in: path
 *         name: commentId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       204:
 *         description: Comentário eliminado com sucesso
 */
router.delete("/:taskId/comments/:commentId", (req, res) => {
  const taskId = +req.params.taskId;
  const commentId = +req.params.commentId;

  if (!canViewTask(req.user.id, taskId)) {
    return res.status(403).json({ error: "Sem acesso" });
  }

  const comment = db
    .prepare("SELECT * FROM comments WHERE id = ?")
    .get(commentId);
  if (!comment) {
    return res.status(404).json({ error: "Comentário não encontrado" });
  }
  if (comment.user_id !== req.user.id) {
    return res
      .status(403)
      .json({ error: "Apenas o autor pode eliminar o comentário" });
  }

  db.prepare("DELETE FROM comments WHERE id = ?").run(commentId);
  res.status(204).send();
});

/**
 * @openapi
 * /api/tasks/get_closed_tasks:
 *   get:
 *     tags: [Tasks]
 *     summary: Obtém todas as tarefas fechadas
 *     description: Obtém todas as tarefas fechadas.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Tarefas fechadas encontradas
 */
router.get("/:projectId/get_closed_tasks", (req, res) => {
  const { projectId } = req.params;

  const tasks = db
    .prepare(
      `SELECT * FROM tasks WHERE status = 'done' AND parent_task_id IS NULL AND task_list_id IN(SELECT id FROM task_lists WHERE project_id = ?)`,
    )
    .all(projectId);
  const assigneesStmt = db.prepare(
    `SELECT u.id, u.username FROM task_assignees ta JOIN users u ON u.id = ta.user_id WHERE ta.task_id = ?`,
  );

  const result = tasks.map((task) => ({
    ...task,
    assignees: assigneesStmt.all(task.id),
  }));

  return res.status(200).json(result);
});

/**
 * @openapi
 * /api/tasks:
 *   get:
 *     tags: [Tasks]
 *     summary: Obter todas as tarefas
 *     description: Obter todas as tarefas.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Tarefas encontradas
 *       401:
 *         description: Token inválido ou ausente
 *       500:
 *         description: Erro ao obter as tarefas
 */
router.get("", (req, res) => {
  const tasks = db.prepare(`SELECT * FROM tasks`).all();

  return res.status(200).json(tasks);
});

/**
 * @openapi
 * /api/tasks/recurrence/{taskId}:
 *   post:
 *     tags: [Tasks]
 *     summary: Cria uma regra de recorrência para uma tarefa
 *     description: Cria uma regra de recorrência para uma tarefa existente.
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: taskId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [frequency, interval, start_date]
 *             properties:
 *               frequency:
 *                 type: string
 *                 enum: [daily, weekly, monthly, yearly]
 *               interval:
 *                 type: integer
 *               weekday:
 *                 type: string
 *                 enum: [monday, tuesday, wednesday, thursday, friday, saturday, sunday]
 *               day_of_month:
 *                 type: integer
 *               month_of_year:
 *                 type: integer
 *               start_date:
 *                 type: string
 *                 format: date-time
 *               end_date:
 *                 type: string
 *                 format: date-time
 *     responses:
 *       201:
 *         description: Regra de recorrência criada com sucesso
 */
router.post("/recurrence/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const {
    frequency,
    interval,
    day_of_month,
    month_of_year,
    start_date,
    end_date,
    rule_type,
  } = req.body;

  const task = getTaskWithContext(taskId);
  if (!task) return res.status(404).json({ message: "Tarefa não encontrada" });
  if (!isTeamAdmin(req.user.id, task.team_id)) {
    return res
      .status(403)
      .json({ message: "Apenas admins podem gerir recorrências" });
  }

  if (getRecurrency(taskId)) {
    return res
      .status(400)
      .json({ message: "Regra de recorrência já existe para esta tarefa" });
  }

  let calculatedDayOfMonth = day_of_month;
  let calculatedMonthOfYear = month_of_year;
  if (!task.due_date) {
    return res.status(400).json({
      message: "Defina um prazo na tarefa antes de criar uma recorrência",
    });
  }
  const calculatedWeekday =
    frequency === "weekly" ? weekdayFromDate(task.due_date) : null;
  if (frequency === "monthly" || frequency === "yearly") {
    const [, month, day] = String(task.due_date)
      .slice(0, 10)
      .split("-")
      .map(Number);
    calculatedDayOfMonth = day;
    if (frequency === "yearly") calculatedMonthOfYear = month;
  }

  db.prepare(
    `
    INSERT INTO recurrence_rules (task_id, frequency, interval, weekday, day_of_month, month_of_year, start_date, end_date, rule_type)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(
    taskId,
    frequency,
    interval,
    calculatedWeekday,
    calculatedDayOfMonth ?? null,
    calculatedMonthOfYear ?? null,
    start_date || task.due_date || new Date().toISOString(),
    end_date ?? null,
    rule_type,
  );

  res.status(201).json({
    message: "Regra de recorrência criada com sucesso",
    recurrence: getRecurrency(taskId),
  });
});

/**
 * @openapi
 * /api/tasks/recurrence/:taskId:
 *   put:
 *     tags: [Tasks]
 *     summary: Atualiza a recurrência da tarefa com o id enviado por parâmetro
 *     description: Atualiza a recurrência da tarefa com o id enviado por parâmetro.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Regra de recorrência atualizada com sucesso
 *       401:
 *         description: Token inválido ou ausente
 *       403:
 *         description: Sem acesso à tarefa
 *       404:
 *         description: Tarefa não encontrada
 *       409:
 *         description: Regra de recorrência não encontrada
 *       500:
 *         description: Erro ao atualizar a regra de recorrência
 */
router.put("/recurrence/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const task = getTaskWithContext(taskId);
  if (!task) return res.status(404).json({ message: "Tarefa não encontrada" });
  if (!isTeamAdmin(req.user.id, task.team_id)) {
    return res
      .status(403)
      .json({ message: "Apenas admins podem gerir recorrências" });
  }

  const recurrence = getRecurrency(taskId);
  if (!recurrence) {
    return res
      .status(404)
      .json({ message: "Regra de recorrência não encontrada" });
  }

  const {
    frequency,
    interval,
    day_of_month,
    month_of_year,
    start_date,
    end_date,
    rule_type,
  } = req.body;
  let calculatedDayOfMonth = day_of_month;
  let calculatedMonthOfYear = month_of_year;
  if (!task.due_date) {
    return res.status(400).json({
      message: "Defina um prazo na tarefa antes de criar uma recorrência",
    });
  }
  const calculatedWeekday =
    frequency === "weekly" ? weekdayFromDate(task.due_date) : null;
  if (frequency === "monthly" || frequency === "yearly") {
    const [, month, day] = String(task.due_date)
      .slice(0, 10)
      .split("-")
      .map(Number);
    calculatedDayOfMonth = day;
    if (frequency === "yearly") calculatedMonthOfYear = month;
  }

  db.prepare(
    `
    UPDATE recurrence_rules
    SET frequency = ?, interval = ?, weekday = ?, day_of_month = ?,
        month_of_year = ?, start_date = ?, end_date = ?, rule_type = ?
    WHERE task_id = ?
  `,
  ).run(
    frequency,
    interval,
    calculatedWeekday,
    calculatedDayOfMonth ?? null,
    calculatedMonthOfYear ?? null,
    start_date || recurrence.start_date || task.due_date || new Date().toISOString(),
    end_date ?? null,
    rule_type,
    taskId,
  );

  res.json({
    message: "Regra de recorrência atualizada com sucesso",
    recurrence: getRecurrency(taskId),
  });
});

/**
 * @openapi
 * /api/tasks/recurrence/{taskId}:
 *   delete:
 *     tags: [Tasks]
 *     summary: Elimina a regra de recorrência de uma tarefa
 *     description: Elimina a regra de recorrência da tarefa. As tarefas já criadas não são afetadas.
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Regra de recorrência eliminada com sucesso
 *       403:
 *         description: Apenas admins podem gerir recorrências
 *       404:
 *         description: Tarefa ou regra de recorrência não encontrada
 */
router.delete("/recurrence/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const task = getTaskWithContext(taskId);
  if (!task) return res.status(404).json({ message: "Tarefa não encontrada" });
  if (!isTeamAdmin(req.user.id, task.team_id)) {
    return res
      .status(403)
      .json({ message: "Apenas admins podem gerir recorrências" });
  }
  if (!getRecurrency(taskId)) {
    return res
      .status(404)
      .json({ message: "Regra de recorrência não encontrada" });
  }
  db.prepare("DELETE FROM recurrence_rules WHERE task_id = ?").run(taskId);
  res.json({ message: "Regra de recorrência eliminada com sucesso" });
});

/**
 * @openapi
 * /api/tasks/change_recurrence_status/:taskId:
 *   put:
 *     tags: [Tasks]
 *     summary: Altera o estado da recurrência de uma tarefa (Ativo ou Inativo)
 *     description: Altera o estado da recurrência de uma tarefa (Ativo ou Inativo).
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Regra de recorrência ativada com sucesso
 *       401:
 *         description: Token inválido ou ausente
 *       403:
 *         description: Sem acesso à tarefa
 *       404:
 *         description: Regra de recorrência não encontrada
 *       500:
 *         description: Erro ao ativar a regra de recorrência
 */
router.put("/change_recurrence_status/:taskId", (req, res) => {
  const taskId = +req.params.taskId;
  const task = getTaskWithContext(taskId);
  const recurrence = getRecurrency(task);

  if (!recurrence) {
    return res
      .status(404)
      .json({ message: "Regra de recorrência não encontrada" });
  }

  const isActive =
    recurrence.active === 1 ||
    recurrence.active === true ||
    String(recurrence.active).toLowerCase() === "true";

  if (isActive) {
    db.prepare("UPDATE recurrence_rules SET active = ? WHERE task_id = ?").run(
      0,
      taskId,
    );
    return res
      .status(200)
      .json({ message: "Regra de recorrência desativada com sucesso" });
  }

  db.prepare("UPDATE recurrence_rules SET active = ? WHERE task_id = ?").run(
    1,
    taskId,
  );
  return res
    .status(200)
    .json({ message: "Regra de recorrência ativada com sucesso" });
});

module.exports = router;
