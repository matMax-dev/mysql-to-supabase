require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const { createClient } = require('@supabase/supabase-js');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// ─── Helpers ────────────────────────────────────────────────────────────────

function getMysqlConfig(body = {}) {
  return {
    host:     body.mysqlHost     || process.env.MYSQL_HOST     || 'localhost',
    port:     body.mysqlPort     || process.env.MYSQL_PORT     || 3306,
    user:     body.mysqlUser     || process.env.MYSQL_USER     || 'root',
    password: body.mysqlPassword || process.env.MYSQL_PASSWORD || '',
    database: body.mysqlDatabase || process.env.MYSQL_DATABASE,
  };
}

function getSupabaseClient(body = {}) {
  const url = body.supabaseUrl || process.env.SUPABASE_URL;
  const key = body.supabaseKey || process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('Faltan credenciales de Supabase');
  return createClient(url, key);
}

// ─── Rutas API ───────────────────────────────────────────────────────────────

// Probar conexión MySQL
app.post('/api/test-mysql', async (req, res) => {
  try {
    const config = getMysqlConfig(req.body);
    if (!config.database) return res.status(400).json({ error: 'Especifica el nombre de la base de datos' });
    const conn = await mysql.createConnection(config);
    await conn.ping();
    await conn.end();
    res.json({ ok: true, message: `Conexión exitosa a "${config.database}"` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Probar conexión Supabase
app.post('/api/test-supabase', async (req, res) => {
  try {
    const supabase = getSupabaseClient(req.body);
    // Simple test: list tables
    const { error } = await supabase.from('_test_connection_xyz_').select('*').limit(1);
    // Cualquier error de "tabla no existe" indica que la conexión SÍ funciona
    const connected = !error || (
      error.code === '42P01' ||
      error.code === 'PGRST116' ||
      (error.message && (
        error.message.includes('does not exist') ||
        error.message.includes('not found') ||
        error.message.includes('schema cache')
      ))
    );
    if (!connected) throw new Error(error.message);
    res.json({ ok: true, message: 'Conexión a Supabase exitosa' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Obtener tablas de MySQL
app.post('/api/tables', async (req, res) => {
  try {
    const config = getMysqlConfig(req.body);
    const conn = await mysql.createConnection(config);

    // Obtener tablas con conteo de filas
    const [tables] = await conn.query(`
      SELECT 
        TABLE_NAME as name,
        TABLE_ROWS as rowCount,
        TABLE_COMMENT as comment
      FROM information_schema.TABLES 
      WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_NAME
    `, [config.database]);

    // Obtener columnas de cada tabla
    const result = [];
    for (const table of tables) {
      const [columns] = await conn.query(`
        SELECT 
          COLUMN_NAME as name,
          DATA_TYPE as type,
          IS_NULLABLE as nullable,
          COLUMN_KEY as keyType,
          EXTRA as extra
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION
      `, [config.database, table.name]);

      result.push({
        name: table.name,
        rowCount: table.rowCount || 0,
        columns: columns
      });
    }

    await conn.end();
    res.json({ tables: result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ─── Convertir tipos MySQL → PostgreSQL ──────────────────────────────────────
function mysqlTypeToPg(col) {
  const t = col.type.toLowerCase();
  const extra = (col.extra || '').toLowerCase();
  const isAutoIncrement = extra.includes('auto_increment');

  if (isAutoIncrement) {
    if (t === 'bigint') return 'bigserial';
    return 'serial';
  }
  if (t === 'tinyint' && col.length === 1) return 'boolean';
  if (['tinyint','smallint'].includes(t))   return 'smallint';
  if (['int','integer','mediumint'].includes(t)) return 'integer';
  if (t === 'bigint')    return 'bigint';
  if (t === 'float')     return 'real';
  if (['double','double precision'].includes(t)) return 'double precision';
  if (['decimal','numeric'].includes(t)) return `numeric(${col.num_precision||10},${col.num_scale||2})`;
  if (t === 'char')      return `char(${col.length||1})`;
  if (t === 'varchar')   return `varchar(${col.length||255})`;
  if (['tinytext','text'].includes(t))  return 'text';
  if (['mediumtext','longtext'].includes(t)) return 'text';
  if (t === 'date')      return 'date';
  if (t === 'time')      return 'time';
  if (t === 'year')      return 'smallint';
  if (['datetime','timestamp'].includes(t)) return 'timestamptz';
  if (['tinyblob','blob','mediumblob','longblob','binary','varbinary'].includes(t)) return 'bytea';
  if (t === 'json')      return 'jsonb';
  if (t === 'bit')       return 'bit';
  if (t === 'enum')      return 'text';
  if (t === 'set')       return 'text';
  return 'text'; // fallback seguro
}

// Generar SQL de estructura para Supabase
app.post('/api/generate-sql', async (req, res) => {
  try {
    const config = getMysqlConfig(req.body);
    const conn = await mysql.createConnection(config);

    // Obtener tablas
    const [tables] = await conn.query(`
      SELECT TABLE_NAME as name
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_NAME
    `, [config.database]);

    const sqls = [];

    for (const table of tables) {
      // Columnas con info completa
      const [columns] = await conn.query(`
        SELECT
          COLUMN_NAME    as name,
          DATA_TYPE      as type,
          CHARACTER_MAXIMUM_LENGTH as length,
          NUMERIC_PRECISION  as num_precision,
          NUMERIC_SCALE      as num_scale,
          IS_NULLABLE    as nullable,
          COLUMN_DEFAULT as defaultVal,
          COLUMN_KEY     as keyType,
          EXTRA          as extra,
          COLUMN_COMMENT as comment
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION
      `, [config.database, table.name]);

      // Claves foráneas
      const [fks] = await conn.query(`
        SELECT
          COLUMN_NAME          as column_name,
          REFERENCED_TABLE_NAME  as ref_table,
          REFERENCED_COLUMN_NAME as ref_column
        FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ?
          AND TABLE_NAME = ?
          AND REFERENCED_TABLE_NAME IS NOT NULL
      `, [config.database, table.name]);

      const fkMap = {};
      fks.forEach(fk => { fkMap[fk.column_name] = fk; });

      // Índices únicos (no PK)
      const [indexes] = await conn.query(`
        SELECT INDEX_NAME, COLUMN_NAME, NON_UNIQUE
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
          AND INDEX_NAME != 'PRIMARY'
        ORDER BY INDEX_NAME, SEQ_IN_INDEX
      `, [config.database, table.name]);

      // Agrupar columnas de índices
      const uniqueIndexes = {};
      indexes.forEach(idx => {
        if (idx.NON_UNIQUE === 0) {
          if (!uniqueIndexes[idx.INDEX_NAME]) uniqueIndexes[idx.INDEX_NAME] = [];
          uniqueIndexes[idx.INDEX_NAME].push(idx.COLUMN_NAME);
        }
      });

      // Construir CREATE TABLE
      const lines = [];
      const pkCols = columns.filter(c => c.keyType === 'PRI').map(c => c.name);

      columns.forEach(col => {
        const pgType = mysqlTypeToPg(col);
        const notNull = col.nullable === 'NO' && !pgType.includes('serial') ? ' NOT NULL' : '';
        let def = '';
        if (col.defaultVal !== null && col.defaultVal !== undefined && !pgType.includes('serial')) {
          if (['CURRENT_TIMESTAMP','now()'].includes(col.defaultVal.toUpperCase?.() || '')) {
            def = ' DEFAULT now()';
          } else if (col.defaultVal === 'NULL') {
            def = ' DEFAULT NULL';
          } else if (['boolean','bool'].includes(pgType)) {
            def = ` DEFAULT ${col.defaultVal === '1' ? 'true' : 'false'}`;
          } else if (['integer','bigint','smallint','real','double precision'].some(t => pgType.startsWith(t))) {
            def = ` DEFAULT ${col.defaultVal}`;
          } else {
            const cleanDefault = col.defaultVal.replace(/^'+|'+$/g, '').replace(/'{2,}/g, "'");
            def = ` DEFAULT '${cleanDefault}'`;
          }
        }
        const comment = col.comment ? ` -- ${col.comment}` : '';
        lines.push(`  "${col.name}" ${pgType}${notNull}${def}${comment}`);
      });

      // Primary key
      if (pkCols.length > 0) {
        lines.push(`  PRIMARY KEY (${pkCols.map(c => `"${c}"`).join(', ')})`);
      }

      // Foreign keys
      fks.forEach(fk => {
        lines.push(`  FOREIGN KEY ("${fk.column_name}") REFERENCES "${fk.ref_table}"("${fk.ref_column}")`);
      });

      let sql = `-- Tabla: ${table.name}\n`;
      sql += `CREATE TABLE IF NOT EXISTS "${table.name}" (\n`;
      sql += lines.join(',\n') + '\n';
      sql += ');\n';

      // Unique indexes
      Object.entries(uniqueIndexes).forEach(([idxName, cols]) => {
        sql += `CREATE UNIQUE INDEX IF NOT EXISTS "${idxName}" ON "${table.name}" (${cols.map(c => `"${c}"`).join(', ')});\n`;
      });

      sqls.push({ table: table.name, sql, deps: fks.map(fk => fk.ref_table) });
    }

    await conn.end();

    // Ordenar tablas por dependencias (topological sort)
    const depMap = {};
    sqls.forEach(s => { depMap[s.table] = s.deps || []; });

    function topoSort(items) {
      const visited = new Set();
      const result = [];
      function visit(name) {
        if (visited.has(name)) return;
        visited.add(name);
        (depMap[name] || []).forEach(dep => {
          if (depMap[dep]) visit(dep); // solo si es una tabla local
        });
        const item = items.find(i => i.table === name);
        if (item) result.push(item);
      }
      items.forEach(i => visit(i.table));
      return result;
    }

    const sortedSqls = topoSort(sqls);

    // Fix default values with extra quotes (e.g. '''value''' → 'value')
    sortedSqls.forEach(s => {
      s.sql = s.sql.replace(/DEFAULT ''{2,}(.*?)''{2,}/g, "DEFAULT '$1'");
    });

    const fullSql = [
      '-- ================================================',
      '-- SQL generado automáticamente para Supabase',
      '-- Base de datos: ' + config.database,
      '-- Generado: ' + new Date().toLocaleString('es'),
      '-- ================================================',
      '-- INSTRUCCIONES:',
      '-- 1. Abre tu proyecto en Supabase',
      '-- 2. Ve a SQL Editor → New query',
      '-- 3. Pega este código y haz clic en "Run"',
      '-- ================================================\n',
      ...sortedSqls.map(s => s.sql)
    ].join('\n');

    res.json({ sql: fullSql, tables: sqls });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Migrar tablas seleccionadas (con SSE para progreso en tiempo real)
app.post('/api/migrate', async (req, res) => {
  const { tables: selectedTables, mysqlHost, mysqlPort, mysqlUser, mysqlPassword, mysqlDatabase, supabaseUrl, supabaseKey } = req.body;

  // Server-Sent Events para progreso en tiempo real
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    const mysqlConfig = getMysqlConfig(req.body);
    const supabase = getSupabaseClient(req.body);
    const conn = await mysql.createConnection(mysqlConfig);

    // Ordenar tablas seleccionadas según dependencias FK
    const [allFks] = await conn.query(`
      SELECT TABLE_NAME as tbl, REFERENCED_TABLE_NAME as ref
      FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
        AND TABLE_NAME IN (${selectedTables.map(() => '?').join(',')})
    `, [mysqlConfig.database, ...selectedTables]);

    const fkDepMap = {};
    selectedTables.forEach(t => { fkDepMap[t] = []; });
    allFks.forEach(({ tbl, ref }) => {
      if (fkDepMap[tbl] && selectedTables.includes(ref)) fkDepMap[tbl].push(ref);
    });

    const visited = new Set();
    const orderedTables = [];
    function visitTable(name) {
      if (visited.has(name)) return;
      visited.add(name);
      (fkDepMap[name] || []).forEach(dep => visitTable(dep));
      orderedTables.push(name);
    }
    selectedTables.forEach(t => visitTable(t));

    send({ type: 'start', total: orderedTables.length });

    const results = [];

    for (let i = 0; i < orderedTables.length; i++) {
      const tableName = orderedTables[i];
      send({ type: 'table_start', table: tableName, index: i + 1, total: orderedTables.length });

      try {
        // Leer todos los datos de MySQL
        const [rows] = await conn.query(`SELECT * FROM \`${tableName}\``);
        send({ type: 'table_read', table: tableName, count: rows.length });

        if (rows.length === 0) {
          results.push({ table: tableName, status: 'empty', inserted: 0 });
          send({ type: 'table_done', table: tableName, status: 'empty', inserted: 0 });
          continue;
        }

        // Insertar en Supabase en lotes de 500
        const BATCH_SIZE = 500;
        let inserted = 0;
        let errors = 0;
        let lastBatchError = null;

        for (let j = 0; j < rows.length; j += BATCH_SIZE) {
          const batch = rows.slice(j, j + BATCH_SIZE);
          
          // Convertir tipos de datos MySQL → compatible con PostgreSQL
          const cleanBatch = batch.map(row => {
            const clean = {};
            for (const [key, val] of Object.entries(row)) {
              if (val instanceof Date) {
                clean[key] = val.toISOString();
              } else if (Buffer.isBuffer(val)) {
                clean[key] = val.toString('base64');
              } else {
                clean[key] = val;
              }
            }
            return clean;
          });

          const { error } = await supabase
            .from(tableName)
            .insert(cleanBatch);

          if (error) {
            errors++;
            lastBatchError = error.message;
            send({ type: 'batch_error', table: tableName, error: error.message + ' | Datos muestra: ' + JSON.stringify(cleanBatch[0]).substring(0, 200) });
          } else {
            inserted += batch.length;
          }

          send({ type: 'batch_done', table: tableName, inserted, total: rows.length });
        }

        const status = errors === 0 ? 'success' : 'partial';
        results.push({ table: tableName, status, inserted, total: rows.length, errors, lastError: lastBatchError });
        send({ type: 'table_done', table: tableName, status, inserted, total: rows.length });

      } catch (tableErr) {
        results.push({ table: tableName, status: 'error', error: tableErr.message });
        send({ type: 'table_error', table: tableName, error: tableErr.message });
      }
    }

    await conn.end();
    send({ type: 'complete', results });
    res.end();

  } catch (err) {
    send({ type: 'fatal_error', error: err.message });
    res.end();
  }
});

// ─── Iniciar servidor ─────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀 Migrador MySQL → Supabase corriendo en: http://localhost:${PORT}\n`);
});
