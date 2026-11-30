import { Router } from 'express';
import { asyncHandler } from '../asyncHandler.js';
import {
  toCampanhaDto,
  validateCampanha,
  encerrarCampanhasVencidas,
  hojeIsoLocal,
} from '../helpers/apacCampanhaHelpers.js';
import { parseDateInput } from '../helpers/dateHelpers.js';
import { auditoriaUsuario } from '../helpers/apacEstoqueHelpers.js';
import {
  existsById,
  parseRouteId,
  statusOrDefault,
  trimOrNull,
} from '../helpers/routeHelpers.js';

const TABLE = 'apac_campanhas';
const CAMPANHA_SELECT = `
  SELECT id, nome, descricao, data_inicio, data_fim, data_evento, meta, arrecadado, status,
         created_at, updated_at
  FROM apac_campanhas
`;
const MSG_NAO_ENCONTRADO = 'Campanha não encontrada.';

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function apacCampanhasRouter(pool) {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (_req, res) => {
      await encerrarCampanhasVencidas(pool);

      const [ativas] = await pool.query(
        `${CAMPANHA_SELECT} WHERE status IN ('planejada', 'ativa') ORDER BY data_inicio ASC`
      );
      const [encerradas] = await pool.query(
        `${CAMPANHA_SELECT} WHERE status IN ('concluida', 'cancelada') ORDER BY data_fim DESC`
      );

      res.json({
        ativas: ativas.map(toCampanhaDto),
        encerradas: encerradas.map(toCampanhaDto),
      });
    })
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      await encerrarCampanhasVencidas(pool);

      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const [rows] = await pool.query(`${CAMPANHA_SELECT} WHERE id = ?`, [id]);
      if (!rows.length) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      res.json(toCampanhaDto(rows[0]));
    })
  );

  r.post(
    '/',
    asyncHandler(async (req, res) => {
      const v = validateCampanha(req.body);
      if (!v.ok) return res.status(400).json({ mensagem: v.error });

      const { nome, descricao, status } = req.body;
      const { data_inicio, data_fim, meta } = v;
      const hoje = hojeIsoLocal();
      const statusInicial =
        data_fim < hoje
          ? 'concluida'
          : statusOrDefault(status, data_inicio <= hoje ? 'ativa' : 'planejada');

      const [result] = await pool.query(
        `INSERT INTO apac_campanhas
          (nome, descricao, data_inicio, data_fim, data_evento, meta, arrecadado, status)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          nome.trim(),
          trimOrNull(descricao),
          data_inicio,
          data_fim,
          data_inicio,
          meta,
          statusInicial,
        ]
      );

      const [created] = await pool.query(`${CAMPANHA_SELECT} WHERE id = ?`, [
        result.insertId,
      ]);

      const dto = toCampanhaDto(created[0]);
      res.status(201).location(`/api/campanhas/${dto.id}`).json(dto);
    })
  );

  r.put(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const v = validateCampanha(req.body);
      if (!v.ok) return res.status(400).json({ mensagem: v.error });

      if (!(await existsById(pool, TABLE, id))) {
        return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });
      }

      const { nome, descricao, status } = req.body;
      const { data_inicio, data_fim, meta } = v;
      const hoje = hojeIsoLocal();
      let statusFinal = typeof status === 'string' ? status : 'ativa';
      if (data_fim < hoje && statusFinal !== 'cancelada') {
        statusFinal = 'concluida';
      }

      await pool.query(
        `UPDATE apac_campanhas SET
          nome = ?, descricao = ?, data_inicio = ?, data_fim = ?, data_evento = ?,
          meta = ?, status = ?
         WHERE id = ?`,
        [
          nome.trim(),
          trimOrNull(descricao),
          data_inicio,
          data_fim,
          data_inicio,
          meta,
          statusFinal,
          id,
        ]
      );

      const [rows] = await pool.query(`${CAMPANHA_SELECT} WHERE id = ?`, [id]);
      res.json(toCampanhaDto(rows[0]));
    })
  );

  r.patch(
    '/:id/doacao',
    asyncHandler(async (req, res) => {
      await encerrarCampanhasVencidas(pool);

      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const valor = Number(req.body?.valor);
      if (!Number.isFinite(valor) || valor <= 0) {
        return res.status(400).json({ mensagem: 'Campo valor deve ser um número positivo.' });
      }

      const doador =
        typeof req.body?.doador === 'string'
          ? req.body.doador.trim()
          : typeof req.body?.responsavel === 'string'
            ? req.body.responsavel.trim()
            : '';

      if (!doador) {
        return res.status(400).json({ mensagem: 'Informe o nome do doador.' });
      }

      const dataLancamento =
        parseDateInput(req.body?.data_lancamento) ||
        parseDateInput(req.body?.data) ||
        hojeIsoLocal();

      const [rows] = await pool.query(`${CAMPANHA_SELECT} WHERE id = ?`, [id]);
      if (!rows.length) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const campanha = rows[0];

      if (['concluida', 'cancelada'].includes(String(campanha.status))) {
        return res.status(400).json({
          mensagem: 'Campanha encerrada. Não é possível registrar doação.',
        });
      }

      const novoArrecadado = Number(campanha.arrecadado) + valor;
      const auditor = auditoriaUsuario(req);
      const conn = await pool.getConnection();

      try {
        await conn.beginTransaction();

        // Atualiza o valor arrecadado da campanha.
        await conn.query(
          'UPDATE apac_campanhas SET arrecadado = ? WHERE id = ?',
          [novoArrecadado, id]
        );

        // Registra a entrada no Financeiro.
        await conn.query(
          `INSERT INTO apac_financeiro_entradas
            (origem, valor, data_lancamento, responsavel, campanha_id, observacoes,
             criado_por_id, criado_por_nome)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            'Doação em dinheiro',
            valor,
            dataLancamento,
            doador,
            id,
            `Doação via campanha “${campanha.nome}”.`,
            auditor.id,
            auditor.nome,
          ]
        );

        // Registra também em apac_doacoes para aparecer no relatório.
        await conn.query(
          `INSERT INTO apac_doacoes
            (tipo, nome, telefone, email, valor, forma_pagamento,
             campanha_id, mensagem, anonimo, data_doacao)
           VALUES (?, ?, NULL, NULL, ?, NULL, ?, ?, 0, ?)`,
          [
            'dinheiro',
            doador,
            valor,
            id,
            `Doação via campanha “${campanha.nome}”.`,
            dataLancamento,
          ]
        );

        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }

      const [updated] = await pool.query(`${CAMPANHA_SELECT} WHERE id = ?`, [id]);
      res.json(toCampanhaDto(updated[0]));
    })
  );

  r.patch(
    '/:id/encerrar',
    asyncHandler(async (req, res) => {
      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const [result] = await pool.query(
        `UPDATE apac_campanhas SET status = 'concluida' WHERE id = ?`,
        [id]
      );

      if (result.affectedRows === 0) {
        return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });
      }

      const [rows] = await pool.query(`${CAMPANHA_SELECT} WHERE id = ?`, [id]);
      res.json(toCampanhaDto(rows[0]));
    })
  );

  r.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).end();

      const [result] = await pool.query(
        'DELETE FROM apac_campanhas WHERE id = ?',
        [id]
      );

      if (result.affectedRows === 0) return res.status(404).end();

      res.status(204).end();
    })
  );

  return r;
}