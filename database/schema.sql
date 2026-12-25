-- Schema MySQL para: Bolão Mega Sena dos amigos do Robertinho 2027
-- Banco: u879188518_bolao27

CREATE DATABASE IF NOT EXISTS `u879188518_bolao27`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `u879188518_bolao27`;

CREATE TABLE IF NOT EXISTS `grupos` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `numero_grupo` INT NOT NULL UNIQUE,
  `nome` VARCHAR(120) NOT NULL,
  `concurso` VARCHAR(80) NOT NULL DEFAULT 'Mega-Sena 2027',
  `valor_cota` DECIMAL(10,2) NOT NULL DEFAULT 30.00,
  `max_participantes` INT NOT NULL DEFAULT 100,
  `participantes_ativos` INT NOT NULL DEFAULT 0,
  `status` ENUM('ABERTO', 'LOTADO', 'APOSTADO', 'FINALIZADO') NOT NULL DEFAULT 'ABERTO',
  `comprovante_url` VARCHAR(255) NULL,
  `dezenas_json` TEXT NULL,
  `criado_em` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `fechado_em` DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `participantes` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `grupo_id` INT NOT NULL,
  `numero_cota` INT NOT NULL,
  `nome` VARCHAR(120) NOT NULL,
  `whatsapp` VARCHAR(30) NOT NULL,
  `cpf_parcial` VARCHAR(20) NULL,
  `quantidade_cotas` INT NOT NULL DEFAULT 1,
  `valor_total` DECIMAL(10,2) NOT NULL,
  `status_pagamento` ENUM('PENDENTE', 'PAGO', 'EXPIRADO', 'CANCELADO') NOT NULL DEFAULT 'PENDENTE',
  `txid` VARCHAR(64) NOT NULL UNIQUE,
  `termo_aceito` TINYINT(1) NOT NULL DEFAULT 1,
  `criado_em` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `pago_em` DATETIME NULL,
  UNIQUE KEY `uq_grupo_cota` (`grupo_id`, `numero_cota`),
  INDEX `idx_participantes_grupo_status` (`grupo_id`, `status_pagamento`),
  CONSTRAINT `fk_participantes_grupo`
    FOREIGN KEY (`grupo_id`) REFERENCES `grupos`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `pagamentos_pix` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `participante_id` INT NOT NULL,
  `grupo_id` INT NOT NULL,
  `txid` VARCHAR(64) NOT NULL UNIQUE,
  `end_to_end_id` VARCHAR(80) NULL,
  `valor` DECIMAL(10,2) NOT NULL,
  `br_code` TEXT NOT NULL,
  `status` ENUM('AGUARDANDO', 'CONFIRMADO', 'EXPIRADO') NOT NULL DEFAULT 'AGUARDANDO',
  `provider` VARCHAR(40) NOT NULL DEFAULT 'sandbox',
  `webhook_payload` TEXT NULL,
  `criado_em` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `confirmado_em` DATETIME NULL,
  INDEX `idx_pix_status` (`status`),
  CONSTRAINT `fk_pix_participante`
    FOREIGN KEY (`participante_id`) REFERENCES `participantes`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Grupo inicial (Grupo 01)
INSERT IGNORE INTO `grupos` (`numero_grupo`, `nome`, `concurso`, `valor_cota`, `max_participantes`, `status`)
VALUES (1, 'Grupo 01 — Amigos do Robertinho', 'Mega-Sena 2027', 30.00, 100, 'ABERTO');
