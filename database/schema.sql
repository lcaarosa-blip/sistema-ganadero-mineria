-- db_ganaderia_manabi.potreros definition

CREATE TABLE `potreros` (
  `id_potrero` int NOT NULL AUTO_INCREMENT,
  `nombre_potrero` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tipo_pasto` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `hectareas` decimal(8,2) NOT NULL,
  `capacidad_maxima` int NOT NULL,
  PRIMARY KEY (`id_potrero`) /*T![clustered_index] CLUSTERED */
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=30001;


-- db_ganaderia_manabi.animales definition

CREATE TABLE `animales` (
  `id_animal` int NOT NULL AUTO_INCREMENT,
  `codigo_arete` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `nombre_alias` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `raza` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `sexo` enum('M','H') COLLATE utf8mb4_unicode_ci NOT NULL,
  `fecha_nacimiento` date NOT NULL,
  `proposito` enum('Leche','Carne','Doble Proposito') COLLATE utf8mb4_unicode_ci NOT NULL,
  `estado` enum('Activo','Vendido','Descartado','Fallecido') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Activo',
  `id_potrero` int NOT NULL,
  PRIMARY KEY (`id_animal`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `codigo_arete` (`codigo_arete`),
  KEY `fk_animales_potreros` (`id_potrero`),
  CONSTRAINT `fk_animales_potreros` FOREIGN KEY (`id_potrero`) REFERENCES `potreros` (`id_potrero`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=60001;


-- db_ganaderia_manabi.pesajes definition

CREATE TABLE `pesajes` (
  `id_pesaje` int NOT NULL AUTO_INCREMENT,
  `id_animal` int NOT NULL,
  `fecha_pesaje` date NOT NULL,
  `peso_kg` decimal(7,2) NOT NULL,
  `condicion_corporal` decimal(3,1) NOT NULL,
  `tipo_suplemento` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Ninguno',
  PRIMARY KEY (`id_pesaje`) /*T![clustered_index] CLUSTERED */,
  KEY `idx_pesajes_fecha` (`fecha_pesaje`),
  KEY `fk_pesajes_animales` (`id_animal`),
  CONSTRAINT `fk_pesajes_animales` FOREIGN KEY (`id_animal`) REFERENCES `animales` (`id_animal`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=30001;


-- db_ganaderia_manabi.produccion_leche definition

CREATE TABLE `produccion_leche` (
  `id_produccion` int NOT NULL AUTO_INCREMENT,
  `id_animal` int NOT NULL,
  `fecha_ordeno` date NOT NULL,
  `litros_manana` decimal(7,2) NOT NULL,
  `litros_tarde` decimal(7,2) NOT NULL,
  PRIMARY KEY (`id_produccion`) /*T![clustered_index] CLUSTERED */,
  UNIQUE KEY `uq_produccion_leche_animal_fecha` (`id_animal`,`fecha_ordeno`),
  KEY `idx_produccion_leche_fecha` (`fecha_ordeno`),
  CONSTRAINT `fk_produccion_leche_animales` FOREIGN KEY (`id_animal`) REFERENCES `animales` (`id_animal`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=30001;


-- db_ganaderia_manabi.registros_sanitarios definition

CREATE TABLE `registros_sanitarios` (
  `id_sanitario` int NOT NULL AUTO_INCREMENT,
  `id_animal` int NOT NULL,
  `fecha_evento` date NOT NULL,
  `tipo_evento` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `diagnostico` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `medicamento` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `costo_usd` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`id_sanitario`) /*T![clustered_index] CLUSTERED */,
  KEY `idx_sanitarios_fecha` (`fecha_evento`),
  KEY `fk_registros_sanitarios_animales` (`id_animal`),
  CONSTRAINT `fk_registros_sanitarios_animales` FOREIGN KEY (`id_animal`) REFERENCES `animales` (`id_animal`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci AUTO_INCREMENT=30001;