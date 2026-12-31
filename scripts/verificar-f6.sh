#!/bin/bash
# Verificación de integración F6 (pregunta libre + endurecimiento) contra el
# dev server. Prerequisitos: BD sembrada (bun run db:seed + sembrar-datos-f3),
# rol de lectura creado (bun scripts/rol-lectura.ts), dev server en :3000.
# El proveedor IA NO hace falta: sin AiConfig la pregunta libre responde 503
# con mensaje útil y el resto (permisos, validaciones, consumo, purga,
# listado con tipo LIBRE) es 100% determinista.
set -u
BASE=http://localhost:3000
JAR=/tmp/f6-cookies.txt
rm -f "$JAR"
pass=0; fail=0

check() { # nombre, esperado, obtenido
  if [ "$2" = "$3" ]; then echo "✓ $1 → $3"; pass=$((pass+1)); else echo "✗ $1 → esperaba $2, obtuve $3"; fail=$((fail+1)); fi
}
check_contiene() { # nombre, aguja, pajar
  if echo "$3" | grep -qF "$2"; then echo "✓ $1"; pass=$((pass+1)); else echo "✗ $1 — no contiene «$2»"; fail=$((fail+1)); fi
}

export DATABASE_URL="postgresql://tereparo@localhost:5432/tereparo?schema=public"

# --- Prerequisitos: rol de lectura + datos para preguntas con resultados ---
bun scripts/rol-lectura.ts > /tmp/f6-rol.log 2>&1 && echo "✓ rol de lectura verificado" && pass=$((pass+1)) || { echo "✗ rol de lectura"; fail=$((fail+1)); }
VENTAS=$(bun -e 'import("/home/z/my-project/te-reparo/src/lib/db").then(async ({db}) => { console.log(await db.venta.count()); process.exit(0) })' 2>/dev/null | tail -1)
[ "${VENTAS:-0}" -gt 0 ] && echo "✓ hay $VENTAS ventas sembradas" && pass=$((pass+1)) || { echo "✗ sin ventas: correr bun scripts/sembrar-datos-f3.ts"; fail=$((fail+1)); }

# --- Login ADMIN (Ranset) ---
code=$(curl -s -o /tmp/f6-login.json -w '%{http_code}' -c "$JAR" -H 'Content-Type: application/json' \
  -d '{"username":"Ranset","password":"Admin.2026*"}' "$BASE/api/auth/login")
check "login ADMIN" 200 "$code"

TALLER=$(curl -s -b "$JAR" "$BASE/api/talleres" | python3 -c "import json,sys;d=json.load(sys.stdin);ts=d if isinstance(d,list) else d.get('talleres',[]);print([t['id'] for t in ts if 'República' in t['nombre']][0])")

# --- VENDEDOR → 403 en los endpoints nuevos ---
rm -f /tmp/f6-vend.txt
code=$(curl -s -o /dev/null -w '%{http_code}' -c /tmp/f6-vend.txt -H 'Content-Type: application/json' \
  -d '{"username":"VendedorRepublica","password":"Vendedor.2026*"}' "$BASE/api/auth/login")
check "login VENDEDOR" 200 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f6-vend.txt -H 'Content-Type: application/json' \
  -X POST -d "{\"pregunta\":\"cuánto vendí\",\"tallerId\":\"$TALLER\"}" "$BASE/api/ia/preguntar")
check "VENDEDOR preguntar → 403" 403 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f6-vend.txt "$BASE/api/ia/consumo")
check "VENDEDOR consumo → 403" 403 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f6-vend.txt -X POST -H 'Content-Type: application/json' \
  -d '{"dias":30}' "$BASE/api/ia/conversaciones/purga")
check "VENDEDOR purga → 403" 403 "$code"

# --- Validaciones de entrada de /api/ia/preguntar ---
code=$(curl -s -o /tmp/f6-e1.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{"tallerId":"'"$TALLER"'"}' "$BASE/api/ia/preguntar")
check "preguntar sin pregunta → 400" 400 "$code"
code=$(curl -s -o /tmp/f6-e2.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{"pregunta":"xy","tallerId":"'"$TALLER"'"}' "$BASE/api/ia/preguntar")
check "preguntar con pregunta corta → 400" 400 "$code"
code=$(curl -s -o /tmp/f6-e3.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{"pregunta":"cuánto vendí hoy"}' "$BASE/api/ia/preguntar")
check "preguntar sin tallerId ni todosTalleres → 400" 400 "$code"
code=$(curl -s -o /tmp/f6-e4.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"pregunta\":\"cuánto vendí hoy\",\"tallerId\":\"no-existe\"}" "$BASE/api/ia/preguntar")
check "preguntar con taller inexistente → 404" 404 "$code"
code=$(curl -s -o /tmp/f6-e5.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{"pregunta":"cuánto vendí hoy","conversacionId":"ajena"}' "$BASE/api/ia/preguntar")
check "preguntar con conversación inexistente → 404" 404 "$code"

# --- Sin proveedor IA configurado → 503 con mensaje útil (la pregunta libre
#     necesita IA para generar el SQL; nada se ejecuta) ---
AI_CONF=$(curl -s -b "$JAR" "$BASE/api/ia/config" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('configurada'))")
if [ "$AI_CONF" = "True" ] || [ "$AI_CONF" = "true" ]; then
  echo "· proveedor IA configurado: se omite el caso 503 (se prueba el flujo completo en su lugar)"
  code=$(curl -s -o /tmp/f6-flujo.ndjson -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
    -X POST -d "{\"pregunta\":\"¿cuál es el producto más vendido?\",\"tallerId\":\"$TALLER\"}" "$BASE/api/ia/preguntar")
  check "preguntar con proveedor → 200 NDJSON" 200 "$code"
  check_contiene "NDJSON llega con meta" '"tipo":"meta"' "$(cat /tmp/f6-flujo.ndjson | head -2)"
  check_contiene "NDJSON llega con fin" '"tipo":"fin"' "$(cat /tmp/f6-flujo.ndjson | tail -2)"
else
  code=$(curl -s -o /tmp/f6-e6.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
    -X POST -d "{\"pregunta\":\"cuánto vendí hoy\",\"tallerId\":\"$TALLER\"}" "$BASE/api/ia/preguntar")
  check "preguntar sin proveedor → 503" 503 "$code"
  check_contiene "mensaje útil del 503" "no está configurado" "$(cat /tmp/f6-e6.json)"
fi

# --- /api/ia/consumo: estructura del período ---
code=$(curl -s -o /tmp/f6-consumo.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/consumo")
check "consumo GET → 200" 200 "$code"
check_contiene "consumo: funcionalidad chat" '"CHAT"' "$(cat /tmp/f6-consumo.json)"
check_contiene "consumo: funcionalidad preguntas" '"PREGUNTAS"' "$(cat /tmp/f6-consumo.json)"
check_contiene "consumo: límite general" '"limites"' "$(cat /tmp/f6-consumo.json)"
python3 - << 'PY' && pass=$((pass+1)) || fail=$((fail+1))
import json
d = json.load(open('/tmp/f6-consumo.json'))
claves = {f['clave'] for f in d['porFuncionalidad']}
assert claves == {'CHAT','REPORTES','PREGUNTAS','IMPORTACIONES','AUDITORIA'}, claves
assert d['periodo']['dias'] == 30
assert d['limites']['general']['max'] == 30 and d['limites']['importacion']['max'] == 300
assert all('cantidad' in f and 'tokensIn' in f for f in d['porFuncionalidad'])
print('✓ consumo: 5 funcionalidades + totales + límites coherentes')
PY

# --- Purga: vista previa y ejecución ---
code=$(curl -s -o /tmp/f6-purga-prev.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/conversaciones/purga?dias=30")
check "purga preview → 200" 200 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/api/ia/conversaciones/purga?dias=45")
check "purga preview con días inválidos → 400" 400 "$code"

# Sembrar una conversación vieja (40 días sin actividad) de forma idempotente
# (limpia las viejas de corridas anteriores y deja EXACTAMENTE una).
# Los logs de Prisma (log: ['query']) van a stdout: filtrar solo la línea final.
bun scripts/sembrar-purga-f6.ts 2>/dev/null | grep -E '^PURGA_ID=' > /tmp/f6-siembra.txt
check_contiene "conversación vieja sembrada" "PURGA_ID=cm" "$(cat /tmp/f6-siembra.txt)"

PREV=$(curl -s -b "$JAR" "$BASE/api/ia/conversaciones/purga?dias=30")
echo "$PREV" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d['conversaciones'],d['mensajes'])" > /tmp/f6-prev.txt
check "preview cuenta exactamente la vieja" "1 1" "$(cat /tmp/f6-prev.txt)"

code=$(curl -s -o /tmp/f6-purga.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{"dias":30}' "$BASE/api/ia/conversaciones/purga")
check "purga POST → 200" 200 "$code"
check_contiene "purga borra la vieja" '"conversaciones":1' "$(cat /tmp/f6-purga.json)"
code=$(curl -s -o /tmp/f6-purga2.json -w '%{http_code}' -b "$JAR" "$BASE/api/ia/conversaciones/purga?dias=30")
check "preview tras purga → 0" 0 "$(python3 -c "import json;print(json.load(open('/tmp/f6-purga2.json'.replace(chr(39),'')))['conversaciones'])" 2>/dev/null || echo x)"
PREV2=$(curl -s -b "$JAR" "$BASE/api/ia/conversaciones/purga?dias=30" | python3 -c "import json,sys;print(json.load(sys.stdin)['conversaciones'])")
check "preview tras purga (releo) → 0" 0 "$PREV2"
code=$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{"dias":15}' "$BASE/api/ia/conversaciones/purga")
check "purga POST con días no permitidos → 400" 400 "$code"

# --- Informes: listado con tipo y detalle LIBRE ---
# Crear un informe LIBRE directo en BD (el flujo IA lo crea en producción);
# idempotente: borrar uno previo de la misma prueba.
INFORME_ID=$(bun -e '
const { db } = await import("/home/z/my-project/te-reparo/src/lib/db");
await db.aiInforme.deleteMany({ where: { titulo: "¿Cuál es el producto más vendido?" } });
const u = await db.usuario.findFirstOrThrow({ where: { username: "Ranset" } });
const i = await db.aiInforme.create({ data: { usuarioId: u.id, tipo: "LIBRE", plantilla: "LIBRE", titulo: "¿Cuál es el producto más vendido?", pregunta: "¿Cuál es el producto más vendido?", periodoDesde: new Date(), periodoHasta: new Date(), contenidoMd: "Respuesta de prueba F6." } });
console.log("INFORME_ID=" + i.id);
' 2>/dev/null | grep -E '^INFORME_ID=' | cut -d= -f2)
check_contiene "informe LIBRE sembrado" "cm" "$INFORME_ID"
LISTADO=$(curl -s -b "$JAR" "$BASE/api/ia/reportes")
check_contiene "listado informa tipo LIBRE" '"tipo":"LIBRE"' "$LISTADO"
DETALLE=$(curl -s -b "$JAR" "$BASE/api/ia/reportes/$INFORME_ID")
check_contiene "detalle trae la pregunta" '"pregunta":"¿Cuál es el producto más vendido?"' "$DETALLE"
check_contiene "detalle trae el tipo" '"tipo":"LIBRE"' "$DETALLE"

# --- Enrutador: sin proveedor ---
if [ "$AI_CONF" != "True" ] && [ "$AI_CONF" != "true" ]; then
  # La intención EXPLÍCITA de preguntar abre la tarjeta (igual que las
  # demás acciones); la consulta en sí fallará con 503 y mensaje útil.
  RESP=$(curl -s -b "$JAR" -H 'Content-Type: application/json' \
    -X POST -d '{"mensaje":"Quiero hacerle una pregunta a los datos","tallerId":"'"$TALLER"'"}' "$BASE/api/ia/chat")
  check_contiene "chip Preguntar (sin proveedor) abre la tarjeta" '"tipoTarjeta":"PREGUNTA"' "$RESP"
  # Una pregunta de datos SUELTA no abre tarjeta: degrada a la disculpa.
  RESP=$(curl -s -b "$JAR" -H 'Content-Type: application/json' \
    -X POST -d '{"mensaje":"¿qué producto se vendió más la semana pasada?","tallerId":"'"$TALLER"'"}' "$BASE/api/ia/chat")
  if echo "$RESP" | grep -q '"tipoTarjeta":"PREGUNTA"'; then
    echo "✗ sin proveedor: abrió una tarjeta PREGUNTA sin IA"; fail=$((fail+1))
  else
    echo "✓ sin proveedor: la pregunta de datos suelta no abre tarjeta PREGUNTA (degrada a disculpa)"; pass=$((pass+1))
  fi
  check_contiene "la disculpa apunta a la configuración" "Configuración" "$RESP"
fi

echo
echo "RESULTADO F6: $pass ✓ · $fail ✗"
[ "$fail" = "0" ] || exit 1
