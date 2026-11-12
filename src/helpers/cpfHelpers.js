const CPF_TABLES = new Set(['pessoas', 'voluntarios']);

/** @param {string} cpf */
export function normalizeCpf(cpf) {
  return cpf.replace(/\D/g, '');
}

/** @param {string} digits */
export function formatCpf(digits) {
  if (digits.length !== 11) return digits;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function calcCpfCheckDigit(base) {
  let sum = 0;
  let weight = base.length + 1;
  for (const char of base) {
    sum += Number(char) * weight--;
  }
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function isValidCpf(cpfDigits) {
  if (!/^\d{11}$/.test(cpfDigits)) return false;
  if (/^(\d)\1{10}$/.test(cpfDigits)) return false;

  const d1 = calcCpfCheckDigit(cpfDigits.slice(0, 9));
  const d2 = calcCpfCheckDigit(cpfDigits.slice(0, 9) + String(d1));

  return d1 === Number(cpfDigits[9]) && d2 === Number(cpfDigits[10]);
}

/**
 * @param {import('mysql2/promise').Pool} pool
 * @param {'pessoas' | 'voluntarios'} table
 * @param {string} cpfDigits
 * @param {number | null} ignoreId
 */
export async function cpfExistsInTable(pool, table, cpfDigits, ignoreId) {
  if (!CPF_TABLES.has(table)) {
    throw new Error(`Tabela inválida para CPF: ${table}`);
  }
  const sql = `
    SELECT id FROM ${table}
    WHERE REPLACE(REPLACE(REPLACE(cpf, '.', ''), '-', ''), ' ', '') = ?
    ${ignoreId != null ? 'AND id != ?' : ''}
    LIMIT 1
  `;
  const params = ignoreId != null ? [cpfDigits, ignoreId] : [cpfDigits];
  const [rows] = await pool.query(sql, params);
  return rows.length > 0;
}