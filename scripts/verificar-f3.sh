#!/bin/bash
# Verificación de integración F3 (informes IA) contra el dev server.
set -u
BASE=http://localhost:3000
JAR=/tmp/f3-cookies.txt
rm -f "$JAR"
pass=0; fail=0

check() { # nombre, esperado, obtenido
  if [ "$2" = "$3" ]; then echo "✓ $1 → $3"; pass=$((pass+1)); else echo "✗ $1 → esperaba $2, obtuve $3"; fail=$((fail+1)); fi
}
check_contiene() { # nombre, aguja, pajar
  if echo "$3" | grep -qF "$2"; then echo "✓ $1"; pass=$((pass+1)); else echo "✗ $1 — no contiene «$2»"; fail=$((fail+1)); fi
}

# Limpieza de ejecuciones anteriores (idempotente): informes y conversaciones de prueba
export DATABASE_URL="postgresql://tereparo@localhost:5432/tereparo?schema=public"
bun -e 'import {db} from "./src/lib/db"; await db.aiInforme.deleteMany({ where: { titulo: { contains: "(prueba)" } } }); await db.$disconnect()' 2>/dev/null

# --- Login ADMIN (Ranset) ---
code=$(curl -s -o /tmp/f3-login.json -w '%{http_code}' -c "$JAR" -H 'Content-Type: application/json' \
  -d '{"username":"Ranset","password":"Admin.2026*"}' "$BASE/api/auth/login")
check "login ADMIN" 200 "$code"

# id del taller República (para los POST que no abarcan todos los talleres)
TALLER=$(curl -s -b "$JAR" "$BASE/api/talleres" | python3 -c "import json,sys;d=json.load(sys.stdin);ts=d if isinstance(d,list) else d.get('talleres',[]);print([t['id'] for t in ts if 'República' in t['nombre']][0])")

# --- GET /api/ia/reportes (lista + catálogo de plantillas) ---
code=$(curl -s -o /tmp/f3-lista.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/reportes")
check "GET /api/ia/reportes" 200 "$code"
n=$(python3 -c "import json;d=json.load(open('/tmp/f3-lista.json'));print(len(d['plantillas']), [p['id'] for p in d['plantillas']])")
check "5 plantillas en catálogo" "5 ['VENTAS', 'TOP_PRODUCTOS', 'STOCK_MUERTO', 'RENTABILIDAD', 'GARANTIAS']" "$n"

# --- POST sin proveedor configurado → 503 útil (no stream) ---
code=$(curl -s -o /tmp/f3-post.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -d "{\"plantilla\":\"VENTAS\",\"desde\":\"2026-11-01\",\"hasta\":\"2026-12-31\",\"todosTalleres\":false,\"tallerId\":\"$TALLER\"}" "$BASE/api/ia/reportes")
check "POST sin configurar IA → 503" 503 "$code"
msg=$(python3 -c "import json;print(json.load(open('/tmp/f3-post.json'))['error'])")
check_contiene "mensaje 503 útil" "El módulo IA no está configurado" "$msg"

# --- Validaciones Zod ---
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -d '{"plantilla":"INVENTARIO_MAGICO","desde":"2026-11-01","hasta":"2026-12-31"}' "$BASE/api/ia/reportes")
check "plantilla desconocida → 400" 400 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -d '{"plantilla":"VENTAS","desde":"2026-12-31","hasta":"2026-11-01"}' "$BASE/api/ia/reportes")
check "período invertido → 400" 400 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -d '{"plantilla":"VENTAS","desde":"2020-01-01","hasta":"2026-12-31"}' "$BASE/api/ia/reportes")
check "período > 400 días → 400" 400 "$code"

# --- VENDEDOR → 403 ---
rm -f /tmp/f3-vend.txt
code=$(curl -s -o /dev/null -w '%{http_code}' -c /tmp/f3-vend.txt -H 'Content-Type: application/json' \
  -d '{"username":"VendedorRepublica","password":"Vendedor.2026*"}' "$BASE/api/auth/login")
check "login VENDEDOR" 200 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f3-vend.txt -H 'Content-Type: application/json' \
  -d '{"plantilla":"VENTAS","desde":"2026-11-01","hasta":"2026-12-31"}' "$BASE/api/ia/reportes")
check "VENDEDOR → 403" 403 "$code"

# --- GET informe inexistente → 404 ---
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/api/ia/reportes/no-existe")
check "GET informe inexistente → 404" 404 "$code"

# --- Chat: mensaje conversacional sin proveedor → disculpa PERSISTIDA como
#     ASSISTANT. (F5 cambió el enrutador: «dame el informe» ahora abre la
#     tarjeta REPORTE sin proveedor — fallback por palabras clave —, así que
#     para probar la disculpa se usa un mensaje SIN palabras clave de acción.)
code=$(curl -s -o /tmp/f3-chat.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -d '{"mensaje":"hola, ¿qué sabes hacer?"}' "$BASE/api/ia/chat")
check "chat sin proveedor → 200 (disculpa)" 200 "$code"
python3 - <<'EOF'
import json
d = json.load(open('/tmp/f3-chat.json'))
r = d['respuesta']
assert r['rol'] == 'ASSISTANT', 'rol'
assert r.get('id'), 'la disculpa debe venir persistida con id'
assert 'proveedor' in r['contenido'], 'contenido'
print(f"✓ disculpa persistida como ASSISTANT (id {r['id'][:8]}…)")
EOF
[ $? -eq 0 ] && pass=$((pass+1)) || { echo "✗ disculpa persistida"; fail=$((fail+1)); }

# --- Persistencia real: sembrar un AiInforme y leerlo por la API ---
ID_INFORME=$(bun -e '
import { db } from "./src/lib/db"
const taller = await db.taller.findFirst({ where: { nombre: { contains: "República" } } })
const inf = await db.aiInforme.create({ data: {
  usuarioId: (await db.usuario.findFirst({ where: { username: "Ranset" } }))!.id,
  tallerId: taller!.id, plantilla: "VENTAS", titulo: "Ventas del período · 01/11/2026–31/12/2026 (prueba)",
  periodoDesde: new Date("2026-11-01"), periodoHasta: new Date("2026-12-31"),
  contenidoMd: "## Resumen ejecutivo\nPrueba de persistencia del informe.", datosJson: "{}" } })
console.log(inf.id); await db.$disconnect()' 2>/dev/null | tail -1)
code=$(curl -s -o /tmp/f3-inf.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/reportes/$ID_INFORME")
check "GET informe sembrado → 200" 200 "$code"
titulo=$(python3 -c "import json;print(json.load(open('/tmp/f3-inf.json'))['informe']['titulo'])")
check_contiene "título del informe" "Ventas del período · 01/11/2026–31/12/2026 (prueba)" "$titulo"
code=$(curl -s -o /tmp/f3-lista2.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/reportes")
check "GET lista con el informe" 200 "$code"
n=$(python3 -c "import json;d=json.load(open('/tmp/f3-lista2.json'));i=[x for x in d['informes'] if '(prueba)' in x['titulo']];print(len(i), i[0]['taller'], i[0]['generadoPor'])" 2>/dev/null)
check "lista: autor y taller resueltos" "1 Te Reparo - República Ranset" "$n"

echo "================================"
echo "PASS: $pass  FAIL: $fail"
exit $fail
