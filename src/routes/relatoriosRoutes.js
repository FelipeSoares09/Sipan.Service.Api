import { Router } from 'express';
import { asyncHandler } from '../asyncHandler.js';
import { formatDateIso, parseDateInput } from '../helpers/dateHelpers.js';
import { parseRouteId, queryString } from '../helpers/routeHelpers.js';

const TIPOS = ['dinheiro', 'produto'];
const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** @param {unknown} n */
function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/** Confere formato yyyy-MM-dd e se a data existe (ex.: rejeita 2026-02-31). */
function dataValida(s) {
  if (typeof s !== 'string' || !DATA_ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Lê e valida os filtros da query string e monta o WHERE (sempre parametrizado).
 * @param {import('express').Request} req
 */
function lerFiltros(req) {
  const deRaw = queryString(req, 'de')?.trim();
  const ateRaw = queryString(req, 'ate')?.trim();
  const tipoRaw = queryString(req, 'tipo')?.trim().toLowerCase();
  const campanhaRaw = queryString(req, 'campanha_id')?.trim();
  const formaRaw = queryString(req, 'forma_pagamento')?.trim();

  const de = deRaw ? parseDateInput(deRaw) : null;
  const ate = ateRaw ? parseDateInput(ateRaw) : null;

  if (de && !dataValida(de)) {
    return { error: 'Parâmetro "de" inválido. Use yyyy-MM-dd.' };
  }
  if (ate && !dataValida(ate)) {
    return { error: 'Parâmetro "ate" inválido. Use yyyy-MM-dd.' };
  }
  if (de && ate && de > ate) {
    return { error: 'A data inicial não pode ser maior que a data final.' };
  }

  if (tipoRaw && !TIPOS.includes(tipoRaw)) {
    return { error: 'Parâmetro "tipo" inválido. Use dinheiro ou produto.' };
  }

  let campanhaId = null;
  if (campanhaRaw) {
    campanhaId = parseRouteId(campanhaRaw);
    if (!campanhaId) return { error: 'Parâmetro "campanha_id" inválido.' };
  }

  const conds = ['1=1'];
  const params = [];
  if (de) {
    conds.push('d.data_doacao >= ?');
    params.push(de);
  }
  if (ate) {
    conds.push('d.data_doacao <= ?');
    params.push(ate);
  }
  if (tipoRaw) {
    conds.push('d.tipo = ?');
    params.push(tipoRaw);
  }
  if (campanhaId) {
    conds.push('d.campanha_id = ?');
    params.push(campanhaId);
  }
  if (formaRaw) {
    conds.push('d.forma_pagamento = ?');
    params.push(formaRaw);
  }

  return {
    filtros: {
      de,
      ate,
      tipo: tipoRaw || null,
      campanha_id: campanhaId,
      forma_pagamento: formaRaw || null,
    },
    where: conds.join(' AND '),
    params,
  };
}

/** Soma só doações em dinheiro (produto não tem valor). */
const SOMA_DINHEIRO = "COALESCE(SUM(CASE WHEN d.tipo = 'dinheiro' THEN d.valor END), 0)";

/** @param {import('mysql2').RowDataPacket} row */
function toLinhaAgrupada(row, chave) {
  return {
    ...chave,
    quantidade: Number(row.quantidade),
    total: round2(row.total),
  };
}

/** @param {import('mysql2/promise').Pool} pool */
export function relatoriosRouter(pool) {
  const r = Router();

  // Relatório de doações: totais calculados no banco (não depende do LIMIT 100 de GET /api/doacoes).
  r.get(
    '/doacoes',
    asyncHandler(async (req, res) => {
      const f = lerFiltros(req);
      if (f.error) return res.status(400).json({ mensagem: f.error });

      const { where, params } = f;

      const [
        [cardsRows],
        [porMesRows],
        [porCampanhaRows],
        [porFormaRows],
        [doacoesRows],
      ] = await Promise.all([
        pool.query(
          `SELECT COUNT(*) AS quantidade,
                  COALESCE(SUM(d.tipo = 'dinheiro'), 0) AS qtd_dinheiro,
                  COALESCE(SUM(d.tipo = 'produto'), 0) AS qtd_produto,
                  ${SOMA_DINHEIRO} AS total
           FROM apac_doacoes d
           WHERE ${where}`,
          params
        ),
        pool.query(
          `SELECT DATE_FORMAT(d.data_doacao, '%Y-%m') AS mes,
                  COUNT(*) AS quantidade,
                  ${SOMA_DINHEIRO} AS total
           FROM apac_doacoes d
           WHERE ${where}
           GROUP BY mes
           ORDER BY mes`,
          params
        ),
        pool.query(
          `SELECT d.campanha_id, c.nome AS campanha,
                  COUNT(*) AS quantidade,
                  ${SOMA_DINHEIRO} AS total
           FROM apac_doacoes d
           LEFT JOIN apac_campanhas c ON c.id = d.campanha_id
           WHERE ${where}
           GROUP BY d.campanha_id, c.nome
           ORDER BY total DESC, c.nome`,
          params
        ),
        // Forma de pagamento só existe para doação em dinheiro.
        pool.query(
          `SELECT COALESCE(NULLIF(TRIM(d.forma_pagamento), ''), 'Não informada') AS forma_pagamento,
                  COUNT(*) AS quantidade,
                  ${SOMA_DINHEIRO} AS total
           FROM apac_doacoes d
           WHERE ${where} AND d.tipo = 'dinheiro'
           GROUP BY forma_pagamento
           ORDER BY total DESC`,
          params
        ),
        pool.query(
          `SELECT d.id, d.data_doacao, d.tipo, d.nome, d.anonimo, d.valor,
                  d.forma_pagamento, d.campanha_id, c.nome AS campanha
           FROM apac_doacoes d
           LEFT JOIN apac_campanhas c ON c.id = d.campanha_id
           WHERE ${where}
           ORDER BY d.data_doacao DESC, d.id DESC`,
          params
        ),
      ]);

      // Itens das doações de produto: uma única consulta (sem N+1).
      const idsProduto = doacoesRows
        .filter((row) => row.tipo === 'produto')
        .map((row) => Number(row.id));
      /** @type {Map<number, {produto: string, quantidade: string, unidade: string}[]>} */
      const itensPorDoacao = new Map();
      if (idsProduto.length) {
        const [itensRows] = await pool.query(
          `SELECT doacao_id, produto, quantidade, unidade
           FROM apac_doacao_itens
           WHERE doacao_id IN (?)
           ORDER BY id`,
          [idsProduto]
        );
        for (const item of itensRows) {
          const id = Number(item.doacao_id);
          if (!itensPorDoacao.has(id)) itensPorDoacao.set(id, []);
          itensPorDoacao.get(id).push({
            produto: item.produto,
            quantidade: item.quantidade,
            unidade: item.unidade,
          });
        }
      }

      const c = cardsRows[0];
      const total = round2(c.total);
      const qtdDinheiro = Number(c.qtd_dinheiro);

      const doacoes = doacoesRows.map((row) => {
        const anonimo = Boolean(row.anonimo);
        const itens = itensPorDoacao.get(Number(row.id)) ?? [];
        // Doador anônimo nunca expõe o nome, mesmo que exista no banco.
        const nome = typeof row.nome === 'string' ? row.nome.trim() : '';
        return {
          id: Number(row.id),
          data: formatDateIso(row.data_doacao),
          tipo: row.tipo,
          doador: anonimo ? 'Anônimo' : nome || 'Não informado',
          anonimo,
          valor: row.valor != null ? Number(row.valor) : null,
          forma_pagamento: row.forma_pagamento || null,
          campanha_id: row.campanha_id != null ? Number(row.campanha_id) : null,
          campanha: row.campanha || null,
          itens,
          itens_resumo: itens
            .map((i) => `${i.produto} (${i.quantidade} ${i.unidade})`)
            .join(', '),
        };
      });

      res.json({
        filtros: f.filtros,
        gerado_em: new Date().toISOString(),
        cards: {
          total,
          quantidade: Number(c.quantidade),
          quantidade_dinheiro: qtdDinheiro,
          quantidade_produto: Number(c.qtd_produto),
          // Ticket médio considera só doações em dinheiro.
          ticket_medio: qtdDinheiro > 0 ? round2(total / qtdDinheiro) : 0,
        },
        por_mes: porMesRows.map((row) => toLinhaAgrupada(row, { mes: row.mes })),
        por_campanha: porCampanhaRows.map((row) =>
          toLinhaAgrupada(row, {
            campanha_id: row.campanha_id != null ? Number(row.campanha_id) : null,
            campanha: row.campanha || 'Sem campanha',
          })
        ),
        por_forma_pagamento: porFormaRows.map((row) =>
          toLinhaAgrupada(row, { forma_pagamento: row.forma_pagamento })
        ),
        doacoes,
      });
    })
  );

  return r;
}
