import os
import random
from datetime import date, timedelta
from pathlib import Path

import mysql.connector
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")
load_dotenv(BASE_DIR.parent / ".env")

use_ssl = os.getenv("DB_SSL", "false").strip().lower() == "true"

conn = mysql.connector.connect(
    host=os.getenv("DB_HOST") or "localhost",
    port=int(os.getenv("DB_PORT") or 3306),
    user=os.getenv("DB_USER") or "root",
    password=os.getenv("DB_PASSWORD", ""),
    database=os.getenv("DB_NAME") or "db_ganaderia_manabi",
    ssl_disabled=not use_ssl,
)

cursor = conn.cursor()

print("1. Insertando 10 potreros...")
potreros_data = [
    ("Potrero El Ceibo", "Saboya", 4.50, 35),
    ("Potrero La Loma", "Brachiaria Brizantha", 6.00, 45),
    ("Potrero Río Chico", "Estrella Africana", 5.20, 40),
    ("Potrero El Bambú", "Tanzania", 3.80, 30),
    ("Potrero La Esperanza", "Saboya", 7.10, 50),
    ("Potrero San José", "Brachiaria Decumbens", 4.00, 30),
    ("Potrero El Mango", "Mombasa", 5.50, 42),
    ("Potrero Agua Clara", "Estrella Africana", 4.80, 38),
    ("Potrero Las Palmas", "Saboya", 6.30, 48),
    ("Potrero Los Laureles", "Brachiaria Brizantha", 5.00, 40),
]
cursor.executemany(
    "INSERT INTO potreros (nombre_potrero, tipo_pasto, hectareas, capacidad_maxima) VALUES (%s, %s, %s, %s)",
    potreros_data
)
conn.commit()

print("2. Insertando 250 animales...")
razas = ["Brahman", "Girolando", "Holstein", "Mestizo", "Brown Swiss", "Gyr"]
nombres = ["Lucero", "Canela", "Estrella", "Manchita", "Toro Bravo", "Paloma", "Mariposa", "Sultán", "Bonita", "Negra", None, None]
estados = ["Activo"] * 215 + ["Vendido"] * 20 + ["Descartado"] * 10 + ["Fallecido"] * 5
random.shuffle(estados)

animales_data = []
hoy = date(2026, 11, 25)

for i in range(1, 251):
    arete = f"EC-MAN-{i:04d}"
    alias = random.choice(nombres)
    raza = random.choice(razas)
    sexo = "H" if raza in ["Girolando", "Holstein", "Gyr"] and random.random() < 0.8 else random.choice(["M", "H"])
    dias_edad = random.randint(120, 2200)
    fecha_nac = hoy - timedelta(days=dias_edad)
    
    if sexo == "M":
        proposito = random.choice(["Carne", "Doble Proposito"])
    else:
        proposito = random.choice(["Leche", "Doble Proposito", "Carne"])
        
    estado = estados[i - 1]
    id_potrero = random.randint(1, 10)
    animales_data.append((arete, alias, raza, sexo, fecha_nac, proposito, estado, id_potrero))

cursor.executemany(
    """INSERT INTO animales 
       (codigo_arete, nombre_alias, raza, sexo, fecha_nacimiento, proposito, estado, id_potrero) 
       VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
    animales_data
)
conn.commit()

# Recuperar IDs, sexo y fecha de nacimiento reales para generar eventos coherentes
cursor.execute("SELECT id_animal, sexo, fecha_nacimiento, proposito FROM animales")
animales_db = cursor.fetchall()

print("3. Insertando 500 registros de pesajes coherentes...")
suplementos = ["Ninguno", "Sal Mineralizada", "Melaza + Urea", "Balanceado Engorde", "Silo de Maíz"]
pesajes_data = []

for _ in range(500):
    id_animal, sexo, fecha_nac, _ = random.choice(animales_db)
    dias_vida = (hoy - fecha_nac).days
    offset = random.randint(0, min(365, max(1, dias_vida - 30)))
    fecha_pesaje = hoy - timedelta(days=offset)
    edad_al_pesaje = (fecha_pesaje - fecha_nac).days
    
    # Peso realista según edad y sexo
    peso_base = 35 + (edad_al_pesaje * (0.48 if sexo == "M" else 0.38))
    peso_kg = round(min(950.0, max(40.0, peso_base + random.uniform(-25, 30))), 2)
    condicion = random.choices([2, 3, 4, 5], weights=[10, 45, 35, 10])[0]
    suplemento = random.choice(suplementos)
    pesajes_data.append((id_animal, fecha_pesaje, peso_kg, condicion, suplemento))

cursor.executemany(
    "INSERT INTO pesajes (id_animal, fecha_pesaje, peso_kg, condicion_corporal, tipo_suplemento) VALUES (%s, %s, %s, %s, %s)",
    pesajes_data
)
conn.commit()

print("4. Insertando 350 registros sanitarios...")
eventos_catalogo = [
    ("Vacunacion", "Prevención Fiebre Aftosa", "Aftogan", 3.50),
    ("Vacunacion", "Prevención Carbón Sintomático", "Bacterina Triple", 2.80),
    ("Desparasitacion", "Control Parásitos Internos/Externos", "Ivermectina 1%", 4.20),
    ("Desparasitacion", "Control Garrapatas", "Cipermetrina", 3.00),
    ("Enfermedad", "Mastitis Subclínica", "Cefalexina Intramamaria", 14.50),
    ("Enfermedad", "Anaplasmosis Bovina", "Oxitetraciclina LA", 18.00),
    ("Tratamiento", "Suplementación Vitamínica", "Complejo B + ADE", 6.50),
]
sanitarios_data = []

for _ in range(350):
    id_animal, _, fecha_nac, _ = random.choice(animales_db)
    dias_vida = (hoy - fecha_nac).days
    fecha_ev = hoy - timedelta(days=random.randint(0, min(500, max(1, dias_vida))))
    tipo, diag, med, costo_base = random.choice(eventos_catalogo)
    costo = round(costo_base + random.uniform(-0.5, 2.5), 2)
    sanitarios_data.append((id_animal, fecha_ev, tipo, diag, med, max(0, costo)))

cursor.executemany(
    "INSERT INTO registros_sanitarios (id_animal, fecha_evento, tipo_evento, diagnostico, medicamento, costo_usd) VALUES (%s, %s, %s, %s, %s, %s)",
    sanitarios_data
)
conn.commit()

print("5. Insertando 400 registros de producción de leche (solo hembras lecheras/doble propósito)...")
hembras_lecheras = [a for a in animales_db if a[1] == "H" and a[3] in ("Leche", "Doble Proposito")]
leche_data = []
pares_usados = set()

while len(leche_data) < 400:
    id_animal, _, fecha_nac, prop = random.choice(hembras_lecheras)
    if (hoy - fecha_nac).days < 700:  # Al menos ~23 meses de edad
        continue
    fecha_ord = hoy - timedelta(days=random.randint(0, 180))
    if (id_animal, fecha_ord) in pares_usados:
        continue
    pares_usados.add((id_animal, fecha_ord))
    
    factor = 1.3 if prop == "Leche" else 0.85
    manana = round(random.uniform(5.0, 14.0) * factor, 2)
    tarde = round(random.uniform(3.5, 10.0) * factor, 2)
    leche_data.append((id_animal, fecha_ord, manana, tarde))

cursor.executemany(
    "INSERT INTO produccion_leche (id_animal, fecha_ordeno, litros_manana, litros_tarde) VALUES (%s, %s, %s, %s)",
    leche_data
)
conn.commit()

cursor.close()
conn.close()
print("¡Carga completada con éxito! Total insertado: 1,510 registros.")