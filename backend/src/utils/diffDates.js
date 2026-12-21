/**
 * Obtém a diferença de dias entre a data de alerta e a data de vencimento
 * @param {*} alertDateStr
 * @param {*} dueDateStr
 * @returns
 */
function getDaysBetweenAlertAndDue(alertDateStr, dueDateStr) {
  if (!alertDateStr || !dueDateStr) return null;

  const alertDate = new Date(alertDateStr);
  const dueDate = new Date(dueDateStr);

  const diffInMs = dueDate - alertDate;
  return Math.round(diffInMs / (1000 * 60 * 60 * 24));
}

/**
 * Valida um número de dias de antecedência do alerta
 * @param {*} value
 * @returns {{ ok: boolean, value: number|null }} value null = sem alerta
 */
function parseAlertOffset(value) {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 3650) {
    return { ok: false, value: null };
  }
  return { ok: true, value: n };
}

/**
 * Calcula a data de alerta (YYYY-MM-DD): o prazo menos X dias
 * @param {*} dueDateStr
 * @param {*} offsetDays
 * @returns
 */
function computeAlertDate(dueDateStr, offsetDays) {
  if (!dueDateStr || offsetDays == null) return null;
  const [y, m, d] = String(dueDateStr).slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d - offsetDays));
  return date.toISOString().slice(0, 10);
}

module.exports = {
  getDaysBetweenAlertAndDue,
  parseAlertOffset,
  computeAlertDate,
};
