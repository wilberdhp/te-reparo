#!/bin/bash
# Verificación de integración F4 (importación IA) contra el dev server.
# Prerequisitos: BD sembrada (bun run db:seed), dev server en :3000 y el
# lote de pruebas creado por scripts/sembrar-lote-f4.ts (se ejecuta aquí).
# El proveedor IA NO hace falta: la etapa de análisis degrada a heurística
# y el procesamiento sin proveedor devuelve 503 útil (camino verificado).
set -u
BASE=http://localhost:3000
JAR=/tmp/f4-cookies.txt
rm -f "$JAR"
pass=0; fail=0

check() { # nombre, esperado, obtenido
  if [ "$2" = "$3" ]; then echo "✓ $1 → $3"; pass=$((pass+1)); else echo "✗ $1 → esperaba $2, obtuve $3"; fail=$((fail+1)); fi
}
check_contiene() { # nombre, aguja, pajar
  if echo "$3" | grep -qF "$2"; then echo "✓ $1"; pass=$((pass+1)); else echo "✗ $1 — no contiene «$2»"; fail=$((fail+1)); fi
}

export DATABASE_URL="postgresql://tereparo@localhost:5432/tereparo?schema=public"

# --- Lote de pruebas (sembrado sin IA: extracción mecánica + cascada) ---
SIEMBRA=$(bun scripts/sembrar-lote-f4.ts 2>/dev/null | grep -E '^(LOTE=|Producto|Filas|Resumen)')
echo "$SIEMBRA" | sed 's/^/  · /'
LOTE=$(echo "$SIEMBRA" | grep '^LOTE=' | cut -d= -f2)
REF_ID=$(echo "$SIEMBRA" | grep '^Producto' | grep -o 'id [a-z0-9]*' | cut -d' ' -f2)
REF_STOCK=$(echo "$SIEMBRA" | grep '^Producto' | grep -o 'stock [0-9-]*' | cut -d' ' -f2)
[ -n "$LOTE" ] && echo "✓ lote sembrado ($LOTE)" && pass=$((pass+1)) || { echo "✗ sin lote"; fail=$((fail+1)); }

# --- Login ADMIN (Ranset) ---
code=$(curl -s -o /tmp/f4-login.json -w '%{http_code}' -c "$JAR" -H 'Content-Type: application/json' \
  -d '{"username":"Ranset","password":"Admin.2026*"}' "$BASE/api/auth/login")
check "login ADMIN" 200 "$code"

TALLER=$(curl -s -b "$JAR" "$BASE/api/talleres" | python3 -c "import json,sys;d=json.load(sys.stdin);ts=d if isinstance(d,list) else d.get('talleres',[]);print([t['id'] for t in ts if 'República' in t['nombre']][0])")

# --- GET /api/ia/importar (lista con taller y autor resueltos) ---
code=$(curl -s -o /tmp/f4-lista.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/importar")
check "GET /api/ia/importar" 200 "$code"
n=$(python3 -c "import json;d=json.load(open('/tmp/f4-lista.json'));i=[x for x in d['importaciones'] if x['id']=='$LOTE'];print(len(i), i[0]['taller'], i[0]['hechoPor'], i[0]['estado'])" 2>/dev/null)
check "lista: lote con autor y taller" "1 Te Reparo - República Ranset BORRADOR" "$n"

# --- VENDEDOR → 403 ---
rm -f /tmp/f4-vend.txt
code=$(curl -s -o /dev/null -w '%{http_code}' -c /tmp/f4-vend.txt -H 'Content-Type: application/json' \
  -d '{"username":"VendedorRepublica","password":"Vendedor.2026*"}' "$BASE/api/auth/login")
check "login VENDEDOR" 200 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f4-vend.txt "$BASE/api/ia/importar")
check "VENDEDOR lista → 403" 403 "$code"
printf 'Producto,Precio\nMica,100\n' > /tmp/f4-mini.csv
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f4-vend.txt -F "archivo=@/tmp/f4-mini.csv;type=text/csv" -F "tallerId=$TALLER" "$BASE/api/ia/importar/analizar")
check "VENDEDOR analizar → 403" 403 "$code"

# --- Analizar: validaciones de entrada ---
code=$(curl -s -o /tmp/f4-a1.json -w '%{http_code}' -b "$JAR" -F "tallerId=$TALLER" "$BASE/api/ia/importar/analizar")
check "analizar sin archivo ni texto → 400" 400 "$code"
printf 'no es un excel' > /tmp/f4-malo.pdf
code=$(curl -s -o /tmp/f4-a2.json -w '%{http_code}' -b "$JAR" -F "archivo=@/tmp/f4-malo.pdf" -F "tallerId=$TALLER" "$BASE/api/ia/importar/analizar")
check "analizar extensión rara → 400" 400 "$code"

# --- Analizar CSV válido SIN proveedor IA → 200 con heurística + aviso ---
code=$(curl -s -o /tmp/f4-a3.json -w '%{http_code}' -b "$JAR" -F "archivo=@/tmp/f4-mini.csv;type=text/csv" -F "tallerId=$TALLER" "$BASE/api/ia/importar/analizar")
check "analizar CSV sin proveedor → 200 (heurística)" 200 "$code"
python3 - <<EOF
import json
d = json.load(open('/tmp/f4-a3.json'))
assert d['iaOk'] is False, 'iaOk debe ser False sin proveedor'
assert 'configurado' in (d.get('iaNota') or ''), 'iaNota debe explicar la causa'
h = d['hojas'][0]
assert h['totalFilas'] == 1, 'filas'
campos = {c['letra']: c['campo'] for c in h['estructura']['columnas']}
assert campos.get('A') == 'nombre' and campos.get('B') == 'precio', f'mapeo heurístico: {campos}'
assert h['estimacion']['chunks'] == 1, 'chunks'
print('✓ analizar: heurística con A=nombre B=precio y aviso de IA')
EOF
[ $? -eq 0 ] && pass=$((pass+1)) || { echo "✗ analizar heurística"; fail=$((fail+1)); }

# --- Procesar SIN proveedor → 503 útil (la IA es obligatoria para enriquecer) ---
ESTR=$(python3 -c "import json;print(json.dumps({'filaEncabezados':0,'columnas':[{'letra':'A','titulo':'Producto','campo':'nombre'},{'letra':'B','titulo':'Precio','campo':'precio'}],'filasIgnorar':[]}))")
code=$(curl -s -o /tmp/f4-p1.json -w '%{http_code}' -b "$JAR" -F "archivo=@/tmp/f4-mini.csv;type=text/csv" -F "tallerId=$TALLER" -F "estructura=$ESTR" -F "hoja=archivo.csv" "$BASE/api/ia/importar/procesar")
check "procesar sin proveedor → 503" 503 "$code"
check_contiene "mensaje 503 útil" "El módulo IA no está configurado" "$(python3 -c "import json;print(json.load(open('/tmp/f4-p1.json'))['error'])")"

# --- Detalle del lote sembrado + totales por estado ---
code=$(curl -s -o /tmp/f4-det.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/importar/$LOTE")
check "GET detalle del lote" 200 "$code"
n=$(python3 -c "import json;d=json.load(open('/tmp/f4-det.json'));t=d['totales'];print(t.get('NUEVO'),t.get('ACTUALIZA'),t.get('DUPLICADO'),t.get('ERROR'),t.get('incluidas'))")
check "totales: 2 nuevos, 1 actualiza, 2 duplicados, 1 error, 3 incluidas" "2 1 2 1 3" "$n"

# --- Filas paginadas (página 1) con diff lado a lado y avisos ---
code=$(curl -s -o /tmp/f4-filas.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/importar/$LOTE/filas?page=1&limit=50")
check "GET filas paginadas" 200 "$code"
python3 - <<EOF
import json
d = json.load(open('/tmp/f4-filas.json'))
filas = {f['numero']: f for f in d['filas']}
assert len(d['filas']) == 6, '6 filas'
assert d['totalPages'] == 1, 'totalPages'
f3 = filas[3]
assert f3['estado'] == 'DUPLICADO' and f3['existente'] and f3['existente']['nombre'], 'diff con existente'
assert f3['confianza'] and f3['confianza'] >= 0.7, 'confianza del difuso'
f6 = filas[6]
assert any('precio anómalo' in a for a in f6['datos']['avisos']), 'aviso precio anómalo'
f7 = filas[7]
assert f7['estado'] == 'DUPLICADO' and 'fila 2' in (f7['error'] or ''), 'duplicado intra-archivo'
assert filas[2]['estado'] == 'ACTUALIZA' and filas[2]['productoId'], 'ACTUALIZA con producto'
assert filas[5]['estado'] == 'ERROR', 'ERROR sin nombre'
print('✓ filas: estados, diff, confianza, avisos e intra-archivo')
EOF
[ $? -eq 0 ] && pass=$((pass+1)) || { echo "✗ contenido de filas"; fail=$((fail+1)); }

# --- Filtro por estado + CSV de errores ---
code=$(curl -s -o /tmp/f4-err.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/importar/$LOTE/filas?estado=ERROR")
check "filtro estado=ERROR" 200 "$code"
n=$(python3 -c "import json;print(len(json.load(open('/tmp/f4-err.json'))['filas']))")
check "una fila de error" 1 "$n"
code=$(curl -s -o /tmp/f4-err.csv -w '%{http_code}' -b "$JAR" "$BASE/api/ia/importar/$LOTE/filas?estado=ERROR&formato=csv")
check "CSV de errores" 200 "$code"
check_contiene "CSV contiene la fila sin nombre" "SIN-NOMBRE" "$(cat /tmp/f4-err.csv)"

# --- Edición in situ ---
FILA4=$(python3 -c "import json;d=json.load(open('/tmp/f4-filas.json'));print([f['id'] for f in d['filas'] if f['numero']==4][0])")
code=$(curl -s -o /tmp/f4-e1.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X PATCH -d "{\"filaId\":\"$FILA4\",\"datos\":{\"precio\":150}}" "$BASE/api/ia/importar/$LOTE/filas")
check "PATCH precio 120→150" 200 "$code"
code=$(curl -s -o /tmp/f4-e2.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X PATCH -d "{\"filaId\":\"$FILA4\",\"datos\":{\"precio\":-5}}" "$BASE/api/ia/importar/$LOTE/filas")
check "PATCH precio negativo → 400" 400 "$code"
# excluir la fila del precio anómalo antes de confirmar
FILA6=$(python3 -c "import json;d=json.load(open('/tmp/f4-filas.json'));print([f['id'] for f in d['filas'] if f['numero']==6][0])")
code=$(curl -s -o /tmp/f4-e3.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X PATCH -d "{\"filaId\":\"$FILA6\",\"incluida\":false}" "$BASE/api/ia/importar/$LOTE/filas")
check "excluir fila de precio anómalo" 200 "$code"

# --- Fila inexistente mientras el lote está en revisión → 404 ---
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/api/ia/importar/$LOTE/filas" -X PATCH -H 'Content-Type: application/json' -d '{"filaId":"no-existe","datos":{"precio":1}}')
check "fila inexistente → 404" 404 "$code"

# --- Confirmación (etapa 7) ---
code=$(curl -s -o /tmp/f4-c1.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{}' "$BASE/api/ia/importar/$LOTE/confirmar")
check "confirmar lote" 200 "$code"
n=$(python3 -c "import json;r=json.load(open('/tmp/f4-c1.json'))['resumen'];print(r['creados'],r['actualizados'],r['omitidos'])")
check "resumen: 1 creado, 1 actualizado, 4 omitidos" "1 1 4" "$n"

# --- Efectos en la BD: producto nuevo con precio editado, stock e INVENTARIO por movimientos ---
LOTE_ID="$LOTE" REF_ID="$REF_ID" REF_STOCK="$REF_STOCK" python3 - <<'EOF'
import json, os, subprocess
r = subprocess.run(['bun', '-e', '''
import {db} from "./src/lib/db"
const nuevo = await db.producto.findFirst({ where: { nombre: "Cable USB-C trenzado 1m" } })
const ref = await db.producto.findUnique({ where: { id: process.env.REF_ID } })
const movs = await db.movimientoInventario.findMany({ where: { nota: { contains: "Importación masiva" } } })
const audit = await db.auditLog.findFirst({ where: { accion: "IMPORTAR_IA", entidadId: process.env.LOTE_ID, datosDespues: { contains: "confirmar" } } })
const lote = await db.importacionLote.findUnique({ where: { id: process.env.LOTE_ID } })
console.log(JSON.stringify({
  nuevo: !!nuevo && Number(nuevo.precio) === 150 && nuevo.cantidad === 20 && nuevo.codigoInterno.startsWith("T"),
  refStock: ref.cantidad,
  movs: movs.length,
  tiposOk: movs.every(m => m.tipo === "ENTRADA"),
  audit: !!audit,
  estado: lote.estado,
}))
await db.$disconnect()
'''], capture_output=True, text=True, env={**os.environ, 'DATABASE_URL': 'postgresql://tereparo@localhost:5432/tereparo?schema=public'})
d = json.loads(r.stdout.strip().splitlines()[-1])
assert d['nuevo'], f'producto nuevo mal creado: {d}'
assert d['refStock'] == int(os.environ['REF_STOCK']) + 5, f"stock de referencia: {d['refStock']}"
assert d['movs'] == 2 and d['tiposOk'], f'movimientos: {d}'
assert d['audit'], 'auditoría del lote'
assert d['estado'] == 'CONFIRMADO', f"estado: {d['estado']}"
print('✓ BD: nuevo creado (precio 150, stock 20, código auto T…), referencia +5, 2 ENTRADA, auditoría y lote CONFIRMADO')
EOF
[ $? -eq 0 ] && pass=$((pass+1)) || { echo "✗ efectos en la BD"; fail=$((fail+1)); }

# --- Después de confirmar: el lote ya no se edita ni se reconfirma ---
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X PATCH -d "{\"filaId\":\"$FILA4\",\"datos\":{\"precio\":999}}" "$BASE/api/ia/importar/$LOTE/filas")
check "editar fila de lote CONFIRMADO → 400" 400 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{}' "$BASE/api/ia/importar/$LOTE/confirmar")
check "reconfirmar → 400" 400 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{}' "$BASE/api/ia/importar/$LOTE")
check "descartar CONFIRMADO → 400" 400 "$code"

# --- 404s ---
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/api/ia/importar/no-existe")
check "lote inexistente → 404" 404 "$code"
# --- Limpieza (dev): movimientos, productos de prueba, lote y stock de referencia ---
REF_ID="$REF_ID" REF_STOCK="$REF_STOCK" bun -e '
import {db} from "./src/lib/db"
await db.movimientoInventario.deleteMany({ where: { nota: { contains: "Importación masiva" } } })
await db.producto.deleteMany({ where: { OR: [{ categoria: "PRUEBA-F4" }, { nombre: "Cable USB-C trenzado 1m" }] } })
await db.importacionLote.deleteMany({ where: { estructuraJson: { contains: "sembrado-f4" } } })
await db.producto.update({ where: { id: process.env.REF_ID! }, data: { cantidad: Number(process.env.REF_STOCK) } })
await db.$disconnect()' >/dev/null 2>&1
echo "  · limpieza de datos de prueba hecha"

echo "================================"
echo "Resultado: $pass pasan, $fail fallan"
[ "$fail" -eq 0 ]
