# 🚀 MySQL → Supabase Migrator

Herramienta visual para migrar bases de datos de MySQL (XAMPP) a Supabase.

---

## 📋 Requisitos previos

- [Node.js](https://nodejs.org/) instalado (versión 16 o superior)
- XAMPP corriendo con tu base de datos MySQL
- Una cuenta y proyecto en [Supabase](https://supabase.com)

---

## ⚡ Instalación rápida

### 1. Instalar dependencias

Abre una terminal en esta carpeta y ejecuta:

```bash
npm install
```

### 2. Configurar credenciales (opcional)

Copia el archivo de ejemplo y edítalo con tus datos:

```bash
cp .env.example .env
```

> También puedes ingresar las credenciales directamente en la interfaz web.

### 3. Iniciar el servidor

```bash
npm start
```

### 4. Abrir la aplicación

Abre tu navegador en: **http://localhost:3000**

---

## 🗂️ Cómo usar la herramienta

### Paso 1 – Conexión
- Ingresa los datos de tu MySQL (host, usuario, contraseña, nombre de BD)
- Ingresa la URL y Service Key de tu proyecto Supabase
- Prueba ambas conexiones con los botones "Probar conexión"

### Paso 2 – Selección de tablas
- Verás todas las tablas de tu base de datos MySQL con sus columnas
- Selecciona las que quieres migrar

### Paso 3 – Migración
- La herramienta migrará las tablas en tiempo real
- Verás el progreso de cada tabla

### Paso 4 – Resultados
- Resumen de filas migradas y posibles errores

---

## ⚠️ Importante antes de migrar

1. **Las tablas deben existir en Supabase** con la misma estructura que en MySQL.
   Puedes crearlas manualmente desde el Table Editor de Supabase o ejecutar el SQL equivalente.

2. **Tipos de datos**: MySQL usa tipos como `INT`, `VARCHAR`, `DATETIME`.
   PostgreSQL (Supabase) usa `integer`, `text`, `timestamptz`. Ajusta si es necesario.

3. **Service Role Key**: Usa la `service_role` key de Supabase (no la `anon` key).
   La encuentras en: **Settings → API → Project API keys**

---

## 📁 Estructura del proyecto

```
mysql-to-supabase/
├── public/
│   └── index.html      # Interfaz visual
├── src/
│   └── server.js       # Servidor Node.js + lógica de migración
├── .env.example        # Plantilla de configuración
├── package.json
└── README.md
```

---

## 🐛 Solución de problemas comunes

| Error | Solución |
|-------|----------|
| `ECONNREFUSED` en MySQL | Verifica que XAMPP esté corriendo y el puerto sea correcto (3306) |
| `Access denied` en MySQL | Verifica usuario y contraseña |
| `Invalid API key` en Supabase | Asegúrate de usar la `service_role` key |
| `relation does not exist` | La tabla no existe en Supabase, créala primero |
| Datos duplicados | Usa la opción upsert; asegúrate de tener columna `id` como clave primaria |

---

Desarrollado para uso educativo 🎓
