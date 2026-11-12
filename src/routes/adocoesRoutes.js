import { Router } from 'express';
import { asyncHandler } from '../asyncHandler.js';
import {
  STATUS_QUE_FINALIZAM_ADOCAO,
  normalizarNome,
  toAdocaoDto,
  validateAdocao,
  validateAssinaturaTermo,
} from '../helpers/adocaoHelpers.js';
import {
  parseRouteId,
  queryBusca,
  queryString,
  trimOrNull,
} from '../helpers/routeHelpers.js';
import { normalizeCpf, formatCpf } from '../helpers/cpfHelpers.js';

const STATUS_EM_ANDAMENTO = ['Pendente', 'Em análise'];
const ANIMAL_STATUS_DISPONIVEL = 'Disponível';
const ANIMAL_STATUS_ADOTADO = 'Adotado';

async function getAnimalDisponivel(pool, animalId) {
  const [rows] = await pool.query('SELECT id, status FROM animais WHERE id = ? LIMIT 1', [
    animalId,
  ]);
  return rows[0] ?? null;
}

async function existeSolicitacaoDuplicada(pool, animalId, cpfStored, ignoreId) {
  const sql = `
    SELECT id FROM solicitacoes_adocao
    WHERE animal_id = ? AND cpf = ? AND status IN (?, ?)
    ${ignoreId != null ? 'AND id != ?' : ''}
    LIMIT 1
  `;
  const params = ignoreId != null
    ? [animalId, cpfStored, ...STATUS_EM_ANDAMENTO, ignoreId]
    : [animalId, cpfStored, ...STATUS_EM_ANDAMENTO];
  const [rows] = await pool.query(sql, params);
  return rows.length > 0;
}

async function finalizarAdocaoDoAnimal(pool, solicitacaoId, animalId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query('UPDATE animais SET status = ? WHERE id = ?', [
      ANIMAL_STATUS_ADOTADO,
      animalId,
    ]);

    await conn.query(
      `UPDATE solicitacoes_adocao
       SET status = 'Recusada'
       WHERE animal_id = ? AND id != ? AND status IN (?, ?)`,
      [animalId, solicitacaoId, ...STATUS_EM_ANDAMENTO]
    );

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

const TABLE = 'solicitacoes_adocao';
const ADOCAO_SELECT = `
  SELECT s.id, s.nome_adotante, s.cpf, s.telefone, s.email, s.endereco,
         s.animal_id, s.motivo, s.tem_outros_animais, s.tem_criancas,
         s.tipo_residencia, s.aceita_termo, s.termo_assinado, s.termo_assinado_em,
         s.termo_assinatura_nome, s.status, s.data_solicitacao,
         a.nome AS animal_nome, a.especie AS animal_especie
  FROM solicitacoes_adocao s
  INNER JOIN animais a ON a.id = s.animal_id
`;
const MSG_NAO_ENCONTRADO = 'Solicitação não encontrada.';
const STATUS_PODE_ASSINAR_TERMO = ['Aprovada', 'Concluída'];

/** Condição SQL que identifica o adotante pelo CPF (formatado ou só dígitos) e e-mail. */
function condicaoAdotante(cpf, email) {
  const digits = normalizeCpf(cpf);
  return {
    sql: '(s.cpf IN (?, ?) AND LOWER(s.email) = ?)',
    params: [formatCpf(digits), digits, email.trim().toLowerCase()],
  };
}

/** Dados mínimos devolvidos ao adotante (sem expor o cadastro completo). */
function toTermoResumo(row) {
  return {
    id: Number(row.id),
    nomeAdotante: row.nome_adotante,
    animalNome: row.animal_nome ?? null,
    animalEspecie: row.animal_especie ?? null,
    status: row.status,
    termoAssinado: Boolean(row.termo_assinado),
    termoAssinadoEm: row.termo_assinado_em
      ? new Date(row.termo_assinado_em).toISOString()
      : null,
  };
}

/**
 * @param {import('mysql2/promise').Pool} pool
 */
export function adocoesRouter(pool) {
  const r = Router();

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const busca = queryBusca(req, ['nome']);
      const status = queryString(req, 'status');

      let sql = `${ADOCAO_SELECT} WHERE 1=1`;
      const params = [];

      if (busca?.trim()) {
        const term = `%${busca.trim().toLowerCase()}%`;
        sql += ` AND (
        LOWER(s.nome_adotante) LIKE ? OR
        s.cpf LIKE ? OR
        LOWER(a.nome) LIKE ?
      )`;
        params.push(term, `%${busca.trim()}%`, term);
      }

      if (status?.trim()) {
        sql += ' AND s.status = ?';
        params.push(status);
      }

      sql += ' ORDER BY s.data_solicitacao DESC, s.nome_adotante ASC';

      const [rows] = await pool.query(sql, params);
      res.json(rows.map(toAdocaoDto));
    })
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const [rows] = await pool.query(`${ADOCAO_SELECT} WHERE s.id = ?`, [id]);
      if (!rows.length) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      res.json(toAdocaoDto(rows[0]));
    })
  );

  r.post(
    '/',
    asyncHandler(async (req, res) => {
      const v = validateAdocao(req.body);
      if (!v.ok) return res.status(400).json({ mensagem: v.error });

      const {
        nomeAdotante,
        cpf,
        telefone,
        email,
        endereco,
        animalId,
        motivo,
        temOutrosAnimais,
        temCriancas,
        tipoResidencia,
        aceitaTermo,
        status,
      } = req.body;

      const animal = await getAnimalDisponivel(pool, animalId);
      if (!animal) {
        return res.status(400).json({ mensagem: 'Animal não encontrado.' });
      }
      if (animal.status !== ANIMAL_STATUS_DISPONIVEL) {
        return res.status(409).json({
          mensagem: `Este animal não está disponível para adoção (status atual: ${animal.status}).`,
        });
      }

      const cpfDigits = normalizeCpf(cpf);
      const cpfStored = formatCpf(cpfDigits);

      if (await existeSolicitacaoDuplicada(pool, animalId, cpfStored, null)) {
        return res.status(409).json({
          mensagem: 'Já existe uma solicitação em andamento para este animal com este CPF.',
        });
      }

      const [result] = await pool.query(
        `INSERT INTO solicitacoes_adocao
      (nome_adotante, cpf, telefone, email, endereco, animal_id, motivo,
       tem_outros_animais, tem_criancas, tipo_residencia, aceita_termo, status, data_solicitacao)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        [
          nomeAdotante.trim(),
          cpfStored,
          telefone.trim(),
          email.trim(),
          trimOrNull(endereco),
          animalId,
          motivo.trim(),
          trimOrNull(temOutrosAnimais),
          trimOrNull(temCriancas),
          tipoResidencia.trim(),
          aceitaTermo ? 1 : 0,
          status || 'Pendente',
        ]
      );

      const [created] = await pool.query(`${ADOCAO_SELECT} WHERE s.id = ?`, [
        result.insertId,
      ]);

      const dto = toAdocaoDto(created[0]);
      res.status(201).location(`/api/adocoes/${dto.id}`).json(dto);
    })
  );

  r.put(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const v = validateAdocao(req.body, { isUpdate: true });
      if (!v.ok) return res.status(400).json({ mensagem: v.error });

      const [atualRows] = await pool.query(
        'SELECT status, animal_id, termo_assinado FROM solicitacoes_adocao WHERE id = ? LIMIT 1',
        [id]
      );
      if (!atualRows.length) {
        return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });
      }
      const atual = atualRows[0];

      const {
        nomeAdotante,
        cpf,
        telefone,
        email,
        endereco,
        animalId,
        motivo,
        temOutrosAnimais,
        temCriancas,
        tipoResidencia,
        aceitaTermo,
        status,
      } = req.body;

      const novoStatus = status || 'Pendente';

      if (novoStatus === 'Concluída' && atual.status !== 'Concluída' && !atual.termo_assinado) {
        return res.status(409).json({
          mensagem:
            'Não é possível concluir a adoção: o termo de responsabilidade ainda não foi assinado.',
        });
      }

      const trocouAnimal = animalId !== atual.animal_id;
      const vaiFinalizar = STATUS_QUE_FINALIZAM_ADOCAO.has(novoStatus);
      const jaEstavaFinalizada = STATUS_QUE_FINALIZAM_ADOCAO.has(atual.status);

      const animal = await getAnimalDisponivel(pool, animalId);
      if (!animal) {
        return res.status(400).json({ mensagem: 'Animal não encontrado.' });
      }
      if (trocouAnimal && !vaiFinalizar && animal.status !== ANIMAL_STATUS_DISPONIVEL) {
        return res.status(409).json({
          mensagem: `Este animal não está disponível para adoção (status atual: ${animal.status}).`,
        });
      }

      const cpfDigits = normalizeCpf(cpf);
      const cpfStored = formatCpf(cpfDigits);

      if (await existeSolicitacaoDuplicada(pool, animalId, cpfStored, id)) {
        return res.status(409).json({
          mensagem: 'Já existe uma solicitação em andamento para este animal com este CPF.',
        });
      }

      await pool.query(
        `UPDATE solicitacoes_adocao SET
        nome_adotante = ?, cpf = ?, telefone = ?, email = ?, endereco = ?,
        animal_id = ?, motivo = ?, tem_outros_animais = ?, tem_criancas = ?,
        tipo_residencia = ?, aceita_termo = ?, status = ?
      WHERE id = ?`,
        [
          nomeAdotante.trim(),
          cpfStored,
          telefone.trim(),
          email.trim(),
          trimOrNull(endereco),
          animalId,
          motivo.trim(),
          trimOrNull(temOutrosAnimais),
          trimOrNull(temCriancas),
          tipoResidencia.trim(),
          aceitaTermo ? 1 : 0,
          novoStatus,
          id,
        ]
      );

      if (vaiFinalizar && !jaEstavaFinalizada) {
        await finalizarAdocaoDoAnimal(pool, id, animalId);
      }

      const [rows] = await pool.query(`${ADOCAO_SELECT} WHERE s.id = ?`, [id]);
      res.json(toAdocaoDto(rows[0]));
    })
  );

  r.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).end();

      const [result] = await pool.query('DELETE FROM solicitacoes_adocao WHERE id = ?', [id]);
      if (result.affectedRows === 0) return res.status(404).end();
      res.status(204).end();
    })
  );

  // --- Assinatura do termo (rotas públicas: o adotante se identifica por CPF + e-mail) ---

  r.post(
    '/termo/consulta',
    asyncHandler(async (req, res) => {
      const v = validateAssinaturaTermo(req.body);
      if (!v.ok) return res.status(400).json({ mensagem: v.error });

      const { cpf, email } = req.body;
      const cond = condicaoAdotante(cpf, email);

      const [rows] = await pool.query(
        `${ADOCAO_SELECT} WHERE ${cond.sql} AND s.status IN (?, ?)
         ORDER BY s.data_solicitacao DESC`,
        [...cond.params, ...STATUS_PODE_ASSINAR_TERMO]
      );

      res.json(rows.map(toTermoResumo));
    })
  );

  r.post(
    '/:id/assinar-termo',
    asyncHandler(async (req, res) => {
      const id = parseRouteId(req.params.id);
      if (!id) return res.status(404).json({ mensagem: MSG_NAO_ENCONTRADO });

      const v = validateAssinaturaTermo(req.body, { assinando: true });
      if (!v.ok) return res.status(400).json({ mensagem: v.error });

      const { cpf, email, nomeAssinatura } = req.body;
      const cond = condicaoAdotante(cpf, email);

      const [rows] = await pool.query(`${ADOCAO_SELECT} WHERE s.id = ? AND ${cond.sql}`, [
        id,
        ...cond.params,
      ]);
      if (!rows.length) {
        return res.status(404).json({
          mensagem: 'Solicitação não encontrada para os dados informados.',
        });
      }
      const atual = rows[0];

      if (atual.termo_assinado) {
        return res.status(409).json({ mensagem: 'O termo desta solicitação já foi assinado.' });
      }
      if (!STATUS_PODE_ASSINAR_TERMO.includes(atual.status)) {
        return res.status(409).json({
          mensagem: 'O termo só pode ser assinado depois que a solicitação for aprovada.',
        });
      }
      if (normalizarNome(nomeAssinatura) !== normalizarNome(atual.nome_adotante)) {
        return res.status(400).json({
          mensagem: 'O nome da assinatura deve ser igual ao nome informado na solicitação.',
        });
      }

      const [result] = await pool.query(
        `UPDATE solicitacoes_adocao
         SET termo_assinado = 1, termo_assinado_em = CURRENT_TIMESTAMP, termo_assinatura_nome = ?
         WHERE id = ? AND termo_assinado = 0`,
        [atual.nome_adotante, id]
      );
      if (result.affectedRows === 0) {
        return res.status(409).json({ mensagem: 'O termo desta solicitação já foi assinado.' });
      }

      const [updated] = await pool.query(`${ADOCAO_SELECT} WHERE s.id = ?`, [id]);
      res.json(toTermoResumo(updated[0]));
    })
  );

  return r;
}
