import { Router } from 'express';
import { asyncHandler } from '../asyncHandler.js';
import { formatDateIso, parseDateInput } from '../helpers/dateHelpers.js';
import { requireObject } from '../helpers/validationHelpers.js';
import { auditoriaUsuario } from '../helpers/apacEstoqueHelpers.js';
import {
  parseRouteId,
  trimOrNull,
} from '../helpers/routeHelpers.js';

const ENTRADA_SELECT = `
  SELECT e.id, e.origem, e.valor, e.data_lancamento, e.responsavel, e.observacoes,
         e.campanha_id, c.nome AS campanha_nome,
         e.criado_por_id, e.criado_por_nome, e.comprovante,
         e.anulado_em, e.anulado_por_id, e.anulado_por_nome, e.motivo_anulacao,
         e.created_at, e.updated_at
  FROM apac_financeiro_entradas e
  LEFT JOIN apac_campanhas c ON c.id = e.campanha_id
`;

const SAIDA_SELECT = `
  SELECT s.id, s.tipo_despesa, s.valor, s.data_lancamento, s.fornecedor, s.observacoes,
         s.animal_id, a.nome AS animal_nome,
         s.criado_por_id, s.criado_por_nome, s.comprovante,
         s.anulado_em, s.anulado_por_id, s.anulado_por_nome, s.motivo_anulacao,
         s.created_at, s.updated_at
  FROM apac_financeiro_saidas s
  LEFT JOIN animais a ON a.id = s.animal_id
`;

/** @param {unknown} value */
function formatDateTimeIso(value) {
  if (value == null) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    const h = String(value.getHours()).padStart(2, '0');
    const mi = String(value.getMinutes()).padStart(2, '0');
    const s = String(value.getSeconds()).padStart(2, '0');
    return `${y}-${m}-${d} ${h}:${mi}:${s}`;
  }
  const str = String(value).trim();
  return str || null;
}

/** @param {import('mysql2').RowDataPacket} row */
function auditoriaAnulacao(row) {
  const anulado = row.anulado_em != null;
  return {
    anulado,
    anulado_em: formatDateTimeIso(row.anulado_em),
    anulado_por_id: row.anulado_por_id != null ? Number(row.anulado_por_id) : null,
    anulado_por_nome: row.anulado_por_nome || null,
    motivo_anulacao: row.motivo_anulacao || null,
  };
}

/** @param {import('mysql2').RowDataPacket} row */
function toEntradaDto(row) {
  return {
    id: Number(row.id),
    origem: row.origem,
    valor: Number(row.valor),
    data_lancamento: formatDateIso(row.data_lancamento),
    responsavel: row.responsavel,
    campanha_id: row.campanha_id != null ? Number(row.campanha_id) : null,
    campanha: row.campanha_nome,
    observacoes: row.observacoes,
    comprovante: row.comprovante,
    criado_por_id: row.criado_por_id != null ? Number(row.criado_por_id) : null,
    criado_por_nome: row.criado_por_nome || null,
    created_at: formatDateTimeIso(row.created_at),
    updated_at: formatDateTimeIso(row.updated_at),
    ...auditoriaAnulacao(row),
  };
}

/** @param {import('mysql2').RowDataPacket} row */
function toSaidaDto(row) {
  return {
    id: Number(row.id),
    tipo: row.tipo_despesa,
    valor: Number(row.valor),
    data_lancamento: formatDateIso(row.data_lancamento),
    fornecedor: row.fornecedor,
    animal_id: row.animal_id != null ? Number(row.animal_id) : null,
    animal: row.animal_nome,
    observacoes: row.observacoes,
    comprovante: row.comprovante,
    criado_por_id: row.criado_por_id != null ? Number(row.criado_por_id) : null,
    criado_por_nome: row.criado_por_nome || null,
    created_at: formatDateTimeIso(row.created_at),
    updated_at: formatDateTimeIso(row.updated_at),
    ...auditoriaAnulacao(row),
  };
}

/** @param {import('mysql2/promise').Pool} pool @param {string} nome */
async function animalIdByNome(pool, nome) {
  if (!nome?.trim()) return null;
  const [rows] = await pool.query(
    'SELECT id FROM animais WHERE LOWER(nome) = LOWER(?) LIMIT 1',
    [nome.trim()]
  );
  return rows[0]?.id ?? null;
}

/** @param {import('mysql2/promise').Pool} pool @param {Record<string, unknown>} body */
async function campanhaIdFromBody(pool, body) {
  if (body.campanha_id != null && body.campanha_id !== '') {
    const id = parseRouteId(body.campanha_id);
    if (!id) return { error: 'Campanha inválida.' };
    const [rows] = await pool.query('SELECT id FROM apac_campanhas WHERE id = ?', [id]);
    if (!rows.length) return { error: 'Campanha não encontrada.' };
    return { id };
  }
  if (typeof body.campanha === 'string' && body.campanha.trim()) {
    const [rows] = await pool.query(
      'SELECT id FROM apac_campanhas WHERE LOWER(nome) = LOWER(?) LIMIT 1',
      [body.campanha.trim()]
    );
    if (!rows.length) return { error: 'Campanha não encontrada. Selecione uma campanha cadastrada.' };
    return { id: Number(rows[0].id) };
  }
  return { id: null };
}

/**
 * @param {import('mysql2/promise').Pool} pool
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {'entrada' | 'saida'} tipo
 */
async function anularLancamento(pool, req, res, tipo) {
  const permissao = req.usuario?.permissao;
  if (!['Administrador', 'Financeiro'].includes(permissao)) {
    return res.status(403).json({
      mensagem: 'Somente Administradores e Financeiro podem anular lançamentos.',
    });
  }

  const id = parseRouteId(req.params.id);
  if (!id) return res.status(404).json({ mensagem: 'Lançamento não encontrado.' });

  const invalid = requireObject(req.body);
  if (invalid) return res.status(400).json({ mensagem: invalid.error });

  const motivo = typeof req.body.motivo === 'string' ? req.body.motivo.trim() : '';
  if (!motivo) {
    return res.status(400).json({ mensagem: 'Informe o motivo da anulação.' });
  }
  if (motivo.length > 500) {
    return res.status(400).json({ mensagem: 'O motivo da anulação excede 500 caracteres.' });
  }

  const tabela =
    tipo === 'entrada' ? 'apac_financeiro_entradas' : 'apac_financeiro_saidas';
  const auditor = auditoriaUsuario(req);

  const [result] = await pool.query(
    `UPDATE ${tabela}
     SET anulado_em = CURRENT_TIMESTAMP, anulado_por_id = ?, anulado_por_nome = ?,
         motivo_anulacao = ?
     WHERE id = ? AND anulado_em IS NULL`,
    [auditor.id, auditor.nome, motivo, id]
  );

  if (result.affectedRows === 0) {
    const [existing] = await pool.query(
      `SELECT anulado_em FROM ${tabela} WHERE id = ?`,
      [id]
    );
    if (!existing.length) {
      return res.status(404).json({ mensagem: 'Lançamento não encontrado.' });
    }
    return res.status(409).json({ mensagem: 'Este lançamento já foi anulado.' });
  }

  if (tipo === 'entrada') {
    const [rows] = await pool.query(`${ENTRADA_SELECT} WHERE e.id = ?`, [id]);
    return res.json(toEntradaDto(rows[0]));
  }
  const [rows] = await pool.query(`${SAIDA_SELECT} WHERE s.id = ?`, [id]);
  return res.json(toSaidaDto(rows[0]));
}

/** @param {import('mysql2/promise').Pool} pool */
export function apacFinanceiroRouter(pool) {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (_req, res) => {
      const [entradas] = await pool.query(
        `${ENTRADA_SELECT} ORDER BY e.data_lancamento DESC, e.id DESC`
      );
      const [saidas] = await pool.query(
        `${SAIDA_SELECT} ORDER BY s.data_lancamento DESC, s.id DESC`
      );
      res.json({
        entradas: entradas.map(toEntradaDto),
        saidas: saidas.map(toSaidaDto),
      });
    })
  );

  r.post(
    '/entradas',
    asyncHandler(async (req, res) => {
      const invalid = requireObject(req.body);
      if (invalid) return res.status(400).json({ mensagem: invalid.error });

      const { origem, valor, responsavel, observacoes, comprovante } = req.body;
      if (typeof origem !== 'string' || !origem.trim()) {
        return res.status(400).json({ mensagem: 'Campo origem é obrigatório.' });
      }
      const valorNum = Number(valor);
      if (!Number.isFinite(valorNum) || valorNum <= 0) {
        return res.status(400).json({ mensagem: 'Campo valor inválido.' });
      }

      const campanha = await campanhaIdFromBody(pool, req.body);
      if (campanha.error) {
        return res.status(400).json({ mensagem: campanha.error });
      }

      const data =
        parseDateInput(req.body.data_lancamento) ||
        parseDateInput(req.body.data) ||
        new Date().toISOString().slice(0, 10);

      const auditor = auditoriaUsuario(req);

      const [result] = await pool.query(
        `INSERT INTO apac_financeiro_entradas
        (origem, valor, data_lancamento, responsavel, campanha_id, observacoes,
         criado_por_id, criado_por_nome, comprovante)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          origem.trim(),
          valorNum,
          data,
          trimOrNull(responsavel),
          campanha.id,
          trimOrNull(observacoes),
          auditor.id,
          auditor.nome,
          trimOrNull(comprovante),
        ]
      );

      const [rows] = await pool.query(`${ENTRADA_SELECT} WHERE e.id = ?`, [
        result.insertId,
      ]);
      const dto = toEntradaDto(rows[0]);
      res.status(201).location(`/api/financeiro/entradas/${dto.id}`).json(dto);
    })
  );

  r.post(
    '/saidas',
    asyncHandler(async (req, res) => {
      const invalid = requireObject(req.body);
      if (invalid) return res.status(400).json({ mensagem: invalid.error });

      const tipo =
        typeof req.body.tipo === 'string'
          ? req.body.tipo
          : typeof req.body.tipo_despesa === 'string'
            ? req.body.tipo_despesa
            : '';
      if (!tipo.trim()) {
        return res.status(400).json({ mensagem: 'Campo tipo é obrigatório.' });
      }

      const valorNum = Number(req.body.valor);
      if (!Number.isFinite(valorNum) || valorNum <= 0) {
        return res.status(400).json({ mensagem: 'Campo valor inválido.' });
      }

      const data =
        parseDateInput(req.body.data_lancamento) ||
        parseDateInput(req.body.data) ||
        new Date().toISOString().slice(0, 10);

      let animalId = req.body.animal_id != null ? parseRouteId(req.body.animal_id) : null;
      if (!animalId && typeof req.body.animal === 'string') {
        animalId = await animalIdByNome(pool, req.body.animal);
      }

      const auditor = auditoriaUsuario(req);

      const [result] = await pool.query(
        `INSERT INTO apac_financeiro_saidas
        (tipo_despesa, valor, data_lancamento, fornecedor, animal_id, observacoes,
         criado_por_id, criado_por_nome, comprovante)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tipo.trim(),
          valorNum,
          data,
          trimOrNull(req.body.fornecedor),
          animalId,
          trimOrNull(req.body.observacoes),
          auditor.id,
          auditor.nome,
          trimOrNull(req.body.comprovante),
        ]
      );

      const [rows] = await pool.query(`${SAIDA_SELECT} WHERE s.id = ?`, [
        result.insertId,
      ]);
      const dto = toSaidaDto(rows[0]);
      res.status(201).location(`/api/financeiro/saidas/${dto.id}`).json(dto);
    })
  );

  r.post(
    '/entradas/:id/anular',
    asyncHandler(async (req, res) => anularLancamento(pool, req, res, 'entrada'))
  );

  r.post(
    '/saidas/:id/anular',
    asyncHandler(async (req, res) => anularLancamento(pool, req, res, 'saida'))
  );

  return r;
}
