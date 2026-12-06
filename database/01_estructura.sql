CREATE DATABASE IF NOT EXISTS db_ganaderia_manabi
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE db_ganaderia_manabi;

CREATE TABLE IF NOT EXISTS potreros (
  id_potrero INT AUTO_INCREMENT PRIMARY KEY,
  nombre_potrero VARCHAR(100) NOT NULL,
  tipo_pasto VARCHAR(100) NOT NULL,
  hectareas DECIMAL(8, 2) NOT NULL,
  capacidad_maxima INT NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS animales (
  id_animal INT AUTO_INCREMENT PRIMARY KEY,
  codigo_arete VARCHAR(50) NOT NULL UNIQUE,
  nombre_alias VARCHAR(100),
  raza VARCHAR(100) NOT NULL,
  sexo ENUM('M', 'H') NOT NULL,
  fecha_nacimiento DATE NOT NULL,
  proposito ENUM('Leche', 'Carne', 'Doble Proposito') NOT NULL,
  estado ENUM('Activo', 'Vendido', 'Descartado', 'Fallecido') NOT NULL DEFAULT 'Activo',
  id_potrero INT NOT NULL,
  CONSTRAINT fk_animales_potreros
    FOREIGN KEY (id_potrero) REFERENCES potreros (id_potrero)
    ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS pesajes (
  id_pesaje INT AUTO_INCREMENT PRIMARY KEY,
  id_animal INT NOT NULL,
  fecha_pesaje DATE NOT NULL,
  peso_kg DECIMAL(7, 2) NOT NULL,
  condicion_corporal DECIMAL(3, 1) NOT NULL,
  tipo_suplemento VARCHAR(100) NOT NULL DEFAULT 'Ninguno',
  CONSTRAINT fk_pesajes_animales
    FOREIGN KEY (id_animal) REFERENCES animales (id_animal)
    ON UPDATE CASCADE
    ON DELETE CASCADE,
  INDEX idx_pesajes_fecha (fecha_pesaje)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS registros_sanitarios (
  id_sanitario INT AUTO_INCREMENT PRIMARY KEY,
  id_animal INT NOT NULL,
  fecha_evento DATE NOT NULL,
  tipo_evento VARCHAR(50) NOT NULL,
  diagnostico VARCHAR(255) NOT NULL,
  medicamento VARCHAR(255) NOT NULL,
  costo_usd DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  CONSTRAINT fk_registros_sanitarios_animales
    FOREIGN KEY (id_animal) REFERENCES animales (id_animal)
    ON UPDATE CASCADE
    ON DELETE CASCADE,
  INDEX idx_sanitarios_fecha (fecha_evento)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS produccion_leche (
  id_produccion INT AUTO_INCREMENT PRIMARY KEY,
  id_animal INT NOT NULL,
  fecha_ordeno DATE NOT NULL,
  litros_manana DECIMAL(7, 2) NOT NULL,
  litros_tarde DECIMAL(7, 2) NOT NULL,
  CONSTRAINT fk_produccion_leche_animales
    FOREIGN KEY (id_animal) REFERENCES animales (id_animal)
    ON UPDATE CASCADE
    ON DELETE CASCADE,
  CONSTRAINT uq_produccion_leche_animal_fecha
    UNIQUE (id_animal, fecha_ordeno),
  INDEX idx_produccion_leche_fecha (fecha_ordeno)
) ENGINE=InnoDB;
