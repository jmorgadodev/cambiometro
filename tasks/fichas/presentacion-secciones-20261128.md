# Presentación de secciones nuevas — 28-11-2026

## Alcance local
Mejorar Patrimonio e intereses, Viajes y misiones y Asesorías externas sobre la rama existente `codex/ficha-probidad-viajes-20261124` (base `c39c0fa7`). Origin/main verificado: `3367d50a`. Se preservan los cambios previos del usuario, el diseño global, las fuentes, los períodos, las comparaciones y los ETL.

La aclaración del usuario pide ordenar lo que ya existe, sin agregar un cálculo de patrimonio ni descargas nuevas. Archivos propios: componentes AuthorityProbidad, AuthorityViajes, AuthorityAsesorias y sus CSS; presentación compartida y pruebas de las filas patrimoniales. Dependencias: particiones locales de ficha ya existentes.

## Aceptación
- Jerarquía y tipografía coherentes; controles utilizables en móvil y teclado.
- Montos del resumen legibles; detalle completo a demanda.
- Las filas muestran los campos adecuados a inmuebles, vehículos, sociedades y otros bienes, con titular y naturaleza del monto conservados.
- No convertir ausencias a cero ni monedas distintas a pesos; no inferir patrimonio neto.
- Servidor local abierto para revisión; sin push ni publicación.

## Verificación
Pendiente: pruebas del módulo, lint y revisión navegador en escritorio/móvil. No ejecutar ETL ni build de publicación.

## Higiene
A: código y esta entrega. D: dependencias reconstruidas desde package-lock con npm ci, necesarias para el servidor local. Respaldos previos de seis archivos y capturas temporales bajo Temp/opencode/fichas-estilo-20261128; conservar respaldo si contiene trabajo único y retirar residuos prescindibles al cerrar.

## Resultado verificado
- Chrome: Senado (Fabiola Campillai) a 1440, 390 y 320 px; Diputados (Sergio Bobadilla) a 1440 px. Tres secciones sin errores de cliente ni desbordes.
- Selector histórico, comparación, foco de teclado y detalle original comprobados en móvil.
- 49 pruebas del módulo aprobadas; las cuatro pruebas del formateo se repitieron tras preservar todos los decimales (4/4). ESLint aprobado; TypeScript sin emisión aprobado; detector de presentación sin hallazgos.
- No se ejecutó el build de publicación ni extracción alguna. Servidor Next abierto en http://127.0.0.1:3000 .
- Se conserva el resumen existente de avalúos y pasivos por separado. No se calcula patrimonio total ni neto. Las filas ahora identifican sociedades/vehículos y conservan la naturaleza del importe, UF y moneda extranjera sin conversión.
- Evidencia B: `transparencia-app/artifacts/fichas-presentacion-20261128/` (4 capturas y revisión de navegador).

## Cierre e higiene
- A creados: dos archivos lib/ficha-probidad-presentacion (implementación y pruebas) y esta entrega. Modificados sobre el baseline: AuthorityProbidad.tsx y los tres CSS de las secciones. Viajes.tsx y Asesorias.tsx se conservaron byte a byte respecto del inicio.
- B conservados: los seis archivos previos en `C:/Users/jorge/Backups/cambiometro/20261118-consolidacion/cleanup-20261128-fichas-presentacion/baseline-previo`; contienen trabajo local previo del usuario. No se tocaron datos ni ETL.
- Temporales de esta tarea inventariados para eliminación: 25 archivos, 1.37 MB. Registro en `C:/Users/jorge/Backups/cambiometro/20261118-consolidacion/cleanup-20261128-fichas-presentacion`.
- Fuente nueva y evidencia: 0.44 MB. Dependencias D reconstruidas con npm ci y lockfile existente: 836.8 MB; necesarias para seguir revisando local. Caché .next activa: 252.6 MB, se conserva para el servidor en uso. No hay export estático nuevo.
- Rama `codex/ficha-probidad-viajes-20261124`; sin commit nuevo, push ni despliegue. El estado conserva cambios locales anteriores.

```text
 M AGENTS.md
 M transparencia-app/components/politico/AuthorityAsesorias.module.css
 M transparencia-app/components/politico/AuthorityAsesorias.tsx
 M transparencia-app/components/politico/AuthorityProbidad.module.css
 M transparencia-app/components/politico/AuthorityProbidad.tsx
 M transparencia-app/components/politico/AuthorityViajes.module.css
 M transparencia-app/components/politico/AuthorityViajes.tsx
 M transparencia-app/lib/lectura-cambiometro.test.ts
 M transparencia-app/lib/lectura-cambiometro.ts
 M transparencia-app/lib/panels-ficha.test.ts
 M transparencia-app/lib/panels-probidad.test.ts
 M transparencia-app/lib/panels-viajes-asesorias.test.ts
?? tasks/fichas/presentacion-secciones-20261128.md
?? transparencia-app/lib/ficha-probidad-presentacion.test.ts
?? transparencia-app/lib/ficha-probidad-presentacion.ts
?? transparencia-app/lib/lectura-asesorias.test.ts
?? transparencia-app/lib/lectura-asesorias.ts
?? transparencia-app/lib/lectura-viajes.test.ts
?? transparencia-app/lib/lectura-viajes.ts
?? transparencia-app/lib/panels-asesorias.test.ts
```

Limpieza completada: 25 archivos temporales retirados con hash verificado; carpeta temporal vacía retirada. Respaldos previos y evidencia conservados.
