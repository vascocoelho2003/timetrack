const express = require("express");
const { db } = require("../db");
const { authMiddleware } = require("../middleware/auth");
const router = express.Router();

router.use(authMiddleware);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// equipas ativas do utilizador autenticado
const MY_TEAMS = `
  SELECT tm.team_id
  FROM team_members tm
  JOIN teams te ON te.id = tm.team_id
  WHERE tm.user_id = ? AND te.active = 'TRUE'
`;

/**
 * @openapi
 * /api/kaizen/plan:
 *   get:
 *     tags: [Kaizen]
 *     summary: Plano de Trabalho - projetos das equipas do utilizador e tarefas com prazo no intervalo
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: from, required: true, schema: { type: string, format: date } }
 *       - { in: query, name: to, required: true, schema: { type: string, format: date } }
 *     responses:
 *       200:
 *         description: Plano retornado com sucesso
 *       400:
 *         description: Datas inválidas
 */
router.get("/plan", (req, res) => {
  const { from, to } = req.query;
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    return res.status(400).json({ error: "Datas inválidas" });
  }

  const projects = db
    .prepare(
      `
        SELECT p.id, p.name
        FROM projects p
        WHERE p.active = 'TRUE' AND p.team_id IN (${MY_TEAMS})
        ORDER BY p.name
      `,
    )
    .all(req.user.id);

  const tasks = db
    .prepare(
      `
        SELECT t.id, t.title, t.status, t.due_date, p.id AS project_id
        FROM tasks t
        JOIN task_lists tl ON tl.id = t.task_list_id AND tl.active = 'TRUE'
        JOIN projects p ON p.id = tl.project_id AND p.active = 'TRUE'
        WHERE p.team_id IN (${MY_TEAMS})
          AND date(t.due_date) BETWEEN ? AND ?
        ORDER BY t.due_date, t.title
      `,
    )
    .all(req.user.id, from, to);

  return res.json({ projects, tasks });
});

module.exports = router;
