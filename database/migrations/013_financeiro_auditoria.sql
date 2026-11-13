-- Auditoria do financeiro: autor do lançamento, comprovante e anulação (soft-delete).
USE sipan;

-- ===== entradas =====
SET @tabela := 'apac_financeiro_entradas';

SET @coluna := 'criado_por_id';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_entradas ADD COLUMN criado_por_id BIGINT UNSIGNED NULL AFTER observacoes',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'criado_por_nome';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_entradas ADD COLUMN criado_por_nome VARCHAR(150) NULL AFTER criado_por_id',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'comprovante';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_entradas ADD COLUMN comprovante VARCHAR(255) NULL AFTER criado_por_nome',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'anulado_em';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_entradas ADD COLUMN anulado_em TIMESTAMP NULL AFTER comprovante',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'anulado_por_id';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_entradas ADD COLUMN anulado_por_id BIGINT UNSIGNED NULL AFTER anulado_em',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'anulado_por_nome';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_entradas ADD COLUMN anulado_por_nome VARCHAR(150) NULL AFTER anulado_por_id',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'motivo_anulacao';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_entradas ADD COLUMN motivo_anulacao VARCHAR(500) NULL AFTER anulado_por_nome',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ===== saidas =====
SET @tabela := 'apac_financeiro_saidas';

SET @coluna := 'criado_por_id';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_saidas ADD COLUMN criado_por_id BIGINT UNSIGNED NULL AFTER observacoes',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'criado_por_nome';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_saidas ADD COLUMN criado_por_nome VARCHAR(150) NULL AFTER criado_por_id',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'comprovante';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_saidas ADD COLUMN comprovante VARCHAR(255) NULL AFTER criado_por_nome',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'anulado_em';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_saidas ADD COLUMN anulado_em TIMESTAMP NULL AFTER comprovante',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'anulado_por_id';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_saidas ADD COLUMN anulado_por_id BIGINT UNSIGNED NULL AFTER anulado_em',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'anulado_por_nome';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_saidas ADD COLUMN anulado_por_nome VARCHAR(150) NULL AFTER anulado_por_id',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @coluna := 'motivo_anulacao';
SET @sql := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = @tabela AND COLUMN_NAME = @coluna) = 0,
  'ALTER TABLE apac_financeiro_saidas ADD COLUMN motivo_anulacao VARCHAR(500) NULL AFTER anulado_por_nome',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
