-- Assinatura online do termo de responsabilidade de adoção.
USE sipan;

SET @col_exists := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'solicitacoes_adocao'
    AND COLUMN_NAME = 'termo_assinado'
);

SET @sql := IF(
  @col_exists = 0,
  'ALTER TABLE solicitacoes_adocao
     ADD COLUMN termo_assinado TINYINT(1) NOT NULL DEFAULT 0 AFTER aceita_termo,
     ADD COLUMN termo_assinado_em DATETIME NULL AFTER termo_assinado,
     ADD COLUMN termo_assinatura_nome VARCHAR(150) NULL AFTER termo_assinado_em',
  'SELECT 1'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
