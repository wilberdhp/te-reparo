#!/bin/bash
# Verificación de integración F5 (auditoría IA) contra el dev server.
# Prerequisitos: BD sembrada (bun run db:seed), dev server en :3000.
# El proveedor IA NO hace falta: sin AiConfig el análisis cae al camino
# mecánico (reglas exactas + umbral estricto de duplicados) con su nota.
set -u
BASE=http://localhost:3000
JAR=/tmp/f5-cookies.txt
rm -f "$JAR"
pass=0; fail=0

check() { # nombre, esperado, obtenido
  if [ "$2" = "$3" ]; then echo "✓ $1 → $3"; pass=$((pass+1)); else echo "✗ $1 → esperaba $2, obtuve $3"; fail=$((fail+1)); fi
}
check_contiene() { # nombre, aguja, pajar
  if echo "$3" | grep -qF "$2"; then echo "✓ $1"; pass=$((pass+1)); else echo "✗ $1 — no contiene «$2»"; fail=$((fail+1)); fi
}

export DATABASE_URL="postgresql://tereparo@localhost:5432/tereparo?schema=public"

# --- Datos de pruebas (patologías sembradas sin IA) ---
SIEMBRA=$(bun scripts/sembrar-auditoria-f5.ts 2>/dev/null | grep -E '^(SEMBrados|ID_)')
echo "$SIEMBRA" | sed 's/^/  · /'
n_sembrados=$(echo "$SIEMBRA" | grep '^SEMBrados=' | cut -d= -f2)
ID_DERIVA=$(echo "$SIEMBRA" | grep '^ID_DERIVA=' | cut -d= -f2)
ID_SERVICIO=$(echo "$SIEMBRA" | grep '^ID_SERVICIO=' | cut -d= -f2)
ID_MONEDA=$(echo "$SIEMBRA" | grep '^ID_MONEDA=' | cut -d= -f2)
ID_BARRAS=$(echo "$SIEMBRA" | grep '^ID_BARRAS=' | cut -d= -f2)
ID_COSTO=$(echo "$SIEMBRA" | grep '^ID_COSTO=' | cut -d= -f2)
ID_MICA1=$(echo "$SIEMBRA" | grep '^ID_MICA1=' | cut -d= -f2)
ID_MICA3=$(echo "$SIEMBRA" | grep '^ID_MICA3=' | cut -d= -f2)
[ "$n_sembrados" = "19" ] && echo "✓ patologías sembradas ($n_sembrados productos)" && pass=$((pass+1)) || { echo "✗ siembra incompleta: $n_sembrados"; fail=$((fail+1)); }

# --- Login ADMIN (Ranset) ---
code=$(curl -s -o /tmp/f5-login.json -w '%{http_code}' -c "$JAR" -H 'Content-Type: application/json' \
  -d '{"username":"Ranset","password":"Admin.2026*"}' "$BASE/api/auth/login")
check "login ADMIN" 200 "$code"

TALLER=$(curl -s -b "$JAR" "$BASE/api/talleres" | python3 -c "import json,sys;d=json.load(sys.stdin);ts=d if isinstance(d,list) else d.get('talleres',[]);print([t['id'] for t in ts if 'República' in t['nombre']][0])")

# --- VENDEDOR → 403 en ambos endpoints ---
rm -f /tmp/f5-vend.txt
code=$(curl -s -o /dev/null -w '%{http_code}' -c /tmp/f5-vend.txt -H 'Content-Type: application/json' \
  -d '{"username":"VendedorRepublica","password":"Vendedor.2026*"}' "$BASE/api/auth/login")
check "login VENDEDOR" 200 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f5-vend.txt -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\"}" "$BASE/api/ia/auditoria")
check "VENDEDOR analizar → 403" 403 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -b /tmp/f5-vend.txt -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\",\"correcciones\":[{\"productoId\":\"x\"}]}" "$BASE/api/ia/auditoria/aplicar")
check "VENDEDOR aplicar → 403" 403 "$code"

# --- Validaciones de entrada ---
code=$(curl -s -o /tmp/f5-e1.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d '{}' "$BASE/api/ia/auditoria")
check "analizar sin tallerId → 400" 400 "$code"
code=$(curl -s -o /tmp/f5-e2.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\"}" "$BASE/api/ia/auditoria/aplicar")
check "aplicar sin correcciones → 400" 400 "$code"
code=$(curl -s -o /tmp/f5-e3.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\",\"correcciones\":[{\"productoId\":\"x\",\"campos\":{\"nombre\":\"hack\"}}]}" "$BASE/api/ia/auditoria/aplicar")
check "aplicar campo fuera de lista blanca → 400" 400 "$code"

# --- Chat sin proveedor: el fallback abre la tarjeta 🧹 sin gastar IA ---
code=$(curl -s -o /tmp/f5-chat.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"mensaje\":\"audita el inventario\",\"tallerId\":\"$TALLER\"}" "$BASE/api/ia/chat")
check "POST /api/ia/chat (sin proveedor)" 200 "$code"
n=$(python3 -c "import json;r=json.load(open('/tmp/f5-chat.json'));print(r['respuesta'].get('tipoTarjeta') or r['respuesta']['contenido'][:30])")
check "fallback por palabras clave abre la tarjeta AUDITORIA" "AUDITORIA" "$n"

# --- POST análisis (mecánico: sin AiConfig el proveedor falla y anota) ---
code=$(curl -s -o /tmp/f5-analisis.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\",\"conIa\":true}" "$BASE/api/ia/auditoria")
check "POST /api/ia/auditoria" 200 "$code"

# Productos activos esperados en el análisis: catálogo actual + las 19
# patologías sembradas (dinámico: el conteo endurecido de la F5 original
# se rompía al sembrar datos de otras fases, p. ej. los de F3).
ESPERADOS=$(bun -e 'const { db } = await import("/home/z/my-project/te-reparo/src/lib/db"); const n = await db.producto.count({ where: { tallerId: process.argv[1], activo: true } }); console.log("ESPERADOS=" + n)' "$TALLER" 2>/dev/null | grep -E '^ESPERADOS=' | cut -d= -f2)
export ESPERADOS

python3 - "$ID_DERIVA" "$ID_SERVICIO" "$ID_MONEDA" "$ID_BARRAS" "$ID_COSTO" "$ID_MICA1" "$ID_MICA3" <<'EOF'
import json, os, sys
id_deriva, id_servicio, id_moneda, id_barras, id_costo, id_mica1, id_mica3 = sys.argv[1:8]
d = json.load(open('/tmp/f5-analisis.json'))
h = d['hallazgos']; r = d['resumen']
def por_producto(regla):
    return [x for x in h if x['regla'] == regla]
def h_de(regla, pid):
    xs = [x for x in por_producto(regla) if x.get('productoId') == pid]
    return xs[0] if xs else None

checks = []
checks.append(('resumen con totales', r['total'] == len(h) and r['total'] > 0))
checks.append(('catálogo completo analizado (dinámico)', r['productosAnalizados'] == int(os.environ.get('ESPERADOS', '0')), r['productosAnalizados']))
checks.append(('severidades cuadran', r['porSeveridad']['ALTA'] + r['porSeveridad']['MEDIA'] + r['porSeveridad']['BAJA'] == r['total']))
checks.append(('sin proveedor → iaNota y fallback', r['conIa'] is False and r['iaNota']))

sn = h_de('STOCK_NEGATIVO', [x for x in h if x['codigo'] == 'F5-001'][0]['productoId']) if any(x['codigo'] == 'F5-001' for x in h) else None
checks.append(('stock negativo detectado (F5-001)', sn is not None and sn['correcciones'] == []))

de = h_de('DERIVA_STOCK', id_deriva)
checks.append(('deriva detectada (F5-002)', de is not None))
if de:
    c = de['correcciones'][0]
    checks.append(('deriva: cuadre +3 sin tocar stock', c['valor'] == 3 and c['campo'] == 'cuadre-historial'))
    checks.append(('deriva: diff documentado', 'movimientos: 7' in c['antes'] and 'movimientos: 10' in c['despues']))

vp = h_de('VENTA_PERDIDA', [x for x in h if x['codigo'] == 'F5-003'][0]['productoId']) if any(x['codigo'] == 'F5-003' for x in h) else None
checks.append(('venta a pérdida (F5-003, informativa)', vp is not None and vp['correcciones'] == []))

cc = h_de('COSTO_CERO', id_costo)
checks.append(('costo cero (F5-004)', cc is not None))
if cc:
    checks.append(('costo sugerido = mediana 50 de su categoría', any(c['campo'] == 'costo' and c['valor'] == 50 for c in cc['correcciones'])))

mo = h_de('MONEDA_INVALIDA', id_moneda)
checks.append(('moneda inválida (F5-008) → CUP', mo is not None and mo['correcciones'][0]['valor'] == 'CUP'))

ba = h_de('BARRAS_VACIO', id_barras)
checks.append(('barras vacías (F5-007) → código interno', ba is not None and ba['correcciones'][0]['valor'] == 'F5-007'))

ne = h_de('NEGATIVO_IMPOSIBLE', [x for x in h if x['codigo'] == 'F5-009'][0]['productoId']) if any(x['codigo'] == 'F5-009' for x in h) else None
checks.append(('negativos imposibles (F5-009, 2 correcciones)', ne is not None and len(ne['correcciones']) == 2))

se = h_de('SERVICIO_STOCK', id_servicio)
checks.append(('servicio con stock (F5-010)', se is not None))
if se:
    checks.append(('servicio: ajuste -4', se['correcciones'][0]['valor'] == -4))

gr = por_producto('CATEGORIA_VARIANTE')
g5 = [x for x in gr if any(v['nombre'] == 'prueba-f5 micas' for v in x.get('extra', {}).get('variantes', []))]
checks.append(('grupo de categorías variantes (micas)', len(g5) == 1))
if g5:
    checks.append(('canónica = la mayoritaria «PRUEBA-F5 Micas»', g5[0]['correcciones'][0]['valor'] == 'PRUEBA-F5 Micas'))
    checks.append(('grupo con los 3 productos', len(g5[0]['extra']['productoIds']) == 3))

dup = [x for x in por_producto('DUPLICADO') if x['codigo'] == 'F5-201']
checks.append(('duplicado sembrado detectado (F5-201)', len(dup) == 1))
if dup:
    checks.append(('par lado a lado (F5-202)', dup[0]['extra']['par']['codigo'] == 'F5-202'))
    checks.append(('duplicado informativo (fusión a mano)', dup[0]['correcciones'] == []))

checks.append(('control sano F5-300 sin hallazgos', not any(x['codigo'] == 'F5-300' for x in h)))
checks.append(('PRECIO_CERO truncada al tope por el catálogo real', r['porRegla'].get('PRECIO_CERO', 0) == 200 and r.get('truncadas', {}).get('PRECIO_CERO', 0) > 0, (r['porRegla'].get('PRECIO_CERO'), r.get('truncadas', {}).get('PRECIO_CERO'))))

fallan = 0
for c in checks:
    nombre, okk = c[0], c[1]
    if okk:
        print(f'✓ {nombre}')
    else:
        print(f'✗ {nombre} — {c[2] if len(c) > 2 else ""}')
        fallan += 1
sys.exit(1 if fallan else 0)
EOF
[ $? -eq 0 ] && pass=$((pass+1)) || { echo "✗ verificación del análisis"; fail=$((fail+1)); }

# --- Aplicar: moneda + barras + negativos + costo (campos) y servicio (ajuste) ---
python3 - "$TALLER" "$ID_MONEDA" "$ID_BARRAS" "$ID_SERVICIO" "$ID_COSTO" > /tmp/f5-apply.json <<'EOF'
import json, sys
taller, id_moneda, id_barras, id_servicio, id_costo = sys.argv[1:6]
correcciones = [
    {"productoId": id_moneda, "campos": {"monedaPrecio": "CUP"}},
    {"productoId": id_barras, "campos": {"codigoBarras": "F5-007"}},
    {"productoId": id_servicio, "ajuste": -4, "motivo": "Auditoría IA: stock de servicio a cero"},
    {"productoId": id_costo, "campos": {"costo": 50}},
]
print(json.dumps({"tallerId": taller, "correcciones": correcciones}))
EOF
code=$(curl -s -o /tmp/f5-aplicado.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d @/tmp/f5-apply.json "$BASE/api/ia/auditoria/aplicar")
check "POST aplicar 4 correcciones" 200 "$code"
n=$(python3 -c "import json;r=json.load(open('/tmp/f5-aplicado.json'));print(r['correcciones'],r['productos'],r['errores'])")
check "resumen: 4 correcciones, 4 productos, 0 errores" "4 4 0" "$n"

# --- Aplicar la deriva (cuadre del historial: movimiento sin tocar stock) ---
code=$(curl -s -o /tmp/f5-cuadre.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\",\"correcciones\":[{\"productoId\":\"$ID_DERIVA\",\"ajuste\":3,\"cuadre\":true,\"motivo\":\"Auditoría IA: cuadre del historial con el stock\"}]}" "$BASE/api/ia/auditoria/aplicar")
check "POST aplicar cuadre de deriva" 200 "$code"
n=$(python3 -c "import json;r=json.load(open('/tmp/f5-cuadre.json'));print(r['correcciones'],r['errores'])")
check "cuadre aplicado sin errores" "1 0" "$n"

# --- Aplicar la categoría canónica a los 3 productos del grupo ---
CORRECCIONES_CAT=$(python3 -c "
import json
print(json.dumps({'tallerId':'$TALLER','correcciones':[
  {'productoId':'$ID_MICA1','campos':{'categoria':'PRUEBA-F5 Micas'}},
  {'productoId':'$ID_MICA3','campos':{'categoria':'PRUEBA-F5 Micas'}}]}))")
code=$(curl -s -o /tmp/f5-cat.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "$CORRECCIONES_CAT" "$BASE/api/ia/auditoria/aplicar")
check "POST aplicar categoría canónica" 200 "$code"
n=$(python3 -c "import json;r=json.load(open('/tmp/f5-cat.json'));print(r['correcciones'],r['productos'],r['errores'])")
check "categoría: 2 correcciones, 2 productos, 0 errores" "2 2 0" "$n"

# --- Ajuste que dejaría el stock en negativo → error por producto (no 500) ---
code=$(curl -s -o /tmp/f5-neg.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\",\"correcciones\":[{\"productoId\":\"$ID_SERVICIO\",\"ajuste\":-99}]}" "$BASE/api/ia/auditoria/aplicar")
check "ajuste imposible → 200 con error por producto" 200 "$code"
n=$(python3 -c "import json;r=json.load(open('/tmp/f5-neg.json'));print(r['correcciones'],r['errores'])")
check "ajuste imposible: 0 aplicadas, 1 error" "0 1" "$n"

# --- Producto de otro taller → error por producto ---
TALLER2=$(curl -s -b "$JAR" "$BASE/api/talleres" | python3 -c "import json,sys;d=json.load(sys.stdin);ts=d if isinstance(d,list) else d.get('talleres',[]);print([t['id'] for t in ts if 'Caridad' in t['nombre']][0])")
code=$(curl -s -o /tmp/f5-otro.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER2\",\"correcciones\":[{\"productoId\":\"$ID_MONEDA\",\"campos\":{\"monedaPrecio\":\"CUP\"}}]}" "$BASE/api/ia/auditoria/aplicar")
check "producto de otro taller → 200 con error" 200 "$code"
n=$(python3 -c "import json;r=json.load(open('/tmp/f5-otro.json'));print(r['correcciones'],r['errores'])")
check "otro taller: 0 aplicadas, 1 error" "0 1" "$n"

# --- Efectos en la BD ---
ID_DERIVA="$ID_DERIVA" ID_SERVICIO="$ID_SERVICIO" ID_MONEDA="$ID_MONEDA" ID_BARRAS="$ID_BARRAS" ID_COSTO="$ID_COSTO" ID_MICA3="$ID_MICA3" python3 - <<'EOF'
import json, os, subprocess
r = subprocess.run(['bun', '-e', '''
import {db} from "./src/lib/db"
const ids = {
  deriva: process.env.ID_DERIVA!, servicio: process.env.ID_SERVICIO!, moneda: process.env.ID_MONEDA!,
  barras: process.env.ID_BARRAS!, costo: process.env.ID_COSTO!, mica3: process.env.ID_MICA3!,
}
const [deriva, servicio, moneda, barras, costo, mica3] = await Promise.all([
  db.producto.findUnique({ where: { id: ids.deriva } }),
  db.producto.findUnique({ where: { id: ids.servicio } }),
  db.producto.findUnique({ where: { id: ids.moneda } }),
  db.producto.findUnique({ where: { id: ids.barras } }),
  db.producto.findUnique({ where: { id: ids.costo } }),
  db.producto.findUnique({ where: { id: ids.mica3 } }),
])
const movs = await db.movimientoInventario.findMany({ where: { nota: { contains: "Auditoría IA" } } })
const audits = await db.auditLog.count({ where: { accion: "AUDITORIA_IA" } })
const saldoDeriva = await db.movimientoInventario.aggregate({ where: { productoId: ids.deriva }, _sum: { cantidad: true } })
// saldo firmado de la deriva: ENTRADA 7 + AJUSTE 3 = 10 = stock
const porTipo = await db.movimientoInventario.groupBy({ by: ["tipo"], where: { productoId: ids.deriva }, _sum: { cantidad: true } })
const e = (t: string) => porTipo.find((g) => g.tipo === t)?._sum.cantidad ?? 0
console.log(JSON.stringify({
  derivaStockSinCambiar: deriva!.cantidad === 10,
  derivaCuadra: e("ENTRADA") - e("VENTA") + (e("AJUSTE") ?? 0) === 10,
  servicioCero: servicio!.cantidad === 0,
  monedaCup: moneda!.monedaPrecio === "CUP",
  barrasFijas: barras!.codigoBarras === "F5-007",
  costoMediana: Number(costo!.costo) === 50,
  micaUnificada: mica3!.categoria === "PRUEBA-F5 Micas",
  movsAuditoria: movs.length,
  movsTiposOk: movs.every((m) => m.tipo === "AJUSTE"),
  movsNotasOk: movs.every((m) => (m.nota ?? "").includes("Auditoría IA")),
  audits,
}))
await db.$disconnect()
'''], capture_output=True, text=True, env={**os.environ, 'DATABASE_URL': 'postgresql://tereparo@localhost:5432/tereparo?schema=public'})
d = json.loads(r.stdout.strip().splitlines()[-1])
assert d['derivaStockSinCambiar'] and d['derivaCuadra'], f'deriva: {d}'
assert d['servicioCero'] and d['monedaCup'] and d['barrasFijas'], f'campos: {d}'
assert d['costoMediana'] and d['micaUnificada'], f'costo/categoria: {d}'
assert d['movsAuditoria'] == 2 and d['movsTiposOk'] and d['movsNotasOk'], f'movimientos: {d}'
assert d['audits'] >= 8, f'auditoría por producto: {d}'
print('✓ BD: deriva cuadrada (stock intacto), servicio a 0, moneda/barras/costo/categoría corregidos, 2 AJUSTE «Auditoría IA», registrarLog por producto')
EOF
[ $? -eq 0 ] && pass=$((pass+1)) || { echo "✗ efectos en la BD"; fail=$((fail+1)); }

# --- Re-análisis: lo corregido ya no dispara ---
code=$(curl -s -o /tmp/f5-re.json -w '%{http_code}' -b "$JAR" -H 'Content-Type: application/json' \
  -X POST -d "{\"tallerId\":\"$TALLER\",\"conIa\":false}" "$BASE/api/ia/auditoria")
check "re-análisis" 200 "$code"
python3 - "$ID_DERIVA" "$ID_SERVICIO" "$ID_MONEDA" <<'EOF'
import json, sys
d = json.load(open('/tmp/f5-re.json'))
h = d['hallazgos']
ids = set(sys.argv[1:4])
de = [x for x in h if x['regla'] == 'DERIVA_STOCK' and x.get('productoId') == sys.argv[1]]
se = [x for x in h if x['regla'] == 'SERVICIO_STOCK' and x.get('productoId') == sys.argv[2]]
mo = [x for x in h if x['regla'] == 'MONEDA_INVALIDA' and x.get('productoId') == sys.argv[3]]
gr = [x for x in h if x['regla'] == 'CATEGORIA_VARIANTE' and any(v['nombre'] == 'prueba-f5 micas' for v in x.get('extra', {}).get('variantes', []))]
assert not de and not se and not mo and not gr, f'quedaron hallazgos corregidos: deriva={len(de)} servicio={len(se)} moneda={len(mo)} grupo={len(gr)}'
print('✓ re-análisis limpio: deriva, servicio, moneda y grupo de categorías ya no disparan')
EOF
[ $? -eq 0 ] && pass=$((pass+1)) || { echo "✗ re-análisis"; fail=$((fail+1)); }

# --- Limpieza ---
bun -e '
import {db} from "./src/lib/db"
await db.movimientoInventario.deleteMany({ where: { OR: [{ nota: { contains: "Auditoría IA" } }, { nota: { contains: "Siembra F5" } }] } })
await db.producto.deleteMany({ where: { codigoInterno: { startsWith: "F5-" } } })
await db.auditLog.deleteMany({ where: { accion: "AUDITORIA_IA" } })
await db.aiConversacion.deleteMany({ where: { titulo: { contains: "audita el inventario" } } })
await db.$disconnect()' >/dev/null 2>&1
echo "  · limpieza de datos de prueba hecha"

echo "================================"
echo "Resultado: $pass pasan, $fail fallan"
[ "$fail" -eq 0 ]
