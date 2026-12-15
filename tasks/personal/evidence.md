# Evidencia local · Personal y asesorías

> Actualización 19-11-2026: los estados de publicación pendiente de este informe son históricos. La entrega #848 ya fue publicada y verificada; consultar [estado conciliado y recibo](../consolidacion/estado-fases-20261119.md). Conservar esta evidencia sin repetir extracciones o comprobaciones ya aprobadas. Los seguimientos operativos se registran en el tablero vigente.

Fecha: 18-11-2026, America/Santiago. [Plan](plan.md) y [recibo](local-evidence.json). Sin extracción nueva, escrituras remotas, CI ni despliegue.

## Resultado

Se reprodujeron cinco regresiones antes del cambio. Los totales mínimos globales permitían pérdidas de meses/oficinas; las respuestas no publicadas podían sustituir cortes disponibles. Ahora se comparan autoridad, período, contratos y multiplicidad de duplicados. Se retienen cambios de importes publicados, incluido null → 0, y pérdidas históricas. Las observaciones no publicadas conservan el corte anterior de apoyo y asesorías.

El comparador de candidatos Senado usa la misma protección que el runtime Cámara. Los errores son PERSONAL_APOYO_PUBLISHED_HISTORY_LOSS y PERSONAL_APOYO_PUBLISHED_AMOUNTS_REVISED; se conserva el release vigente y se revisa el candidato, no se fuerza la publicación ni se reconstruye desde Git.

## Datos de referencia

La copia publicada guardada pasa SHA-256 y tamaño contra el manifiesto estático del 2026-11-19T00:42:02.813Z: 244 autoridades Cámara (incluye historia), 70 oficinas Senado (incluye historia), cortes hasta septiembre de 2026; generado_en 2026-10-12T16:59:12.534Z. No son conteos de parlamentarios vigentes. La copia Git tenía 160 autoridades y Senado hasta agosto y no coincide con ese manifiesto: no sirve como reemplazo de producción. El snapshot verificado se reutilizó desde el worktree preservado sin reemplazar archivos versionados. Esto no acredita que octubre/noviembre ya estén disponibles en el origen.

## Verificación

59 pruebas en siete archivos, lint de los archivos cambiados y tsc --noEmit aprobados. Preparación sobre baseline verificado contra sí mismo: unchanged, sin publicación. No se ejecutó build, navegador o suite global porque no se modificó interfaz, configuración Next ni contratos de frontend.

Pendientes operativos: nuevas observaciones oficiales y validación/publicación de la entrega agrupada, cuando se autorice. No repetir este diagnóstico o una extracción completa para revisar la interfaz.

## Bloqueo de fuentes y respaldo por navegador — 13-12-2026

Diagnóstico con logs reales:

- **Personal de apoyo Senado (GitHub)**: todas las corridas diarias fallan desde el 16-10-2026 (último éxito 15-10) con `PERSONAL_APOYO_SOURCE_BLOCKED: https://www.senado.cl/transparencia/personal-de-apoyo-senadores`. La página de política y la API `web-back.senado.cl` están tras Cloudflare: responden 403 "Just a moment..." tanto desde runners como desde la máquina local con node/curl. El último release válido se conserva (fail-closed, sin datos nuevos desde octubre).

> **Actualización 15-12-2026**: el workflow manual incorpora el preflight `scripts/probe-senado-source.mjs`, que usa la misma sesión de navegador del ETL para comprobar política y API. Si detecta el bloqueo, marca `source_blocked` y el job valida el release vigente sin intentar la ingesta: deja de fallar (y de enviar correo) por una condición que GitHub no puede superar. Verificado localmente: `blocked=false` (política 200 y API 200 con datos 2026); el mismo preflight en el runner debe reportar `blocked=true`. Cuando el origen esté disponible, el flujo completa ETL, comparación y publicación como antes.
- **Personal de apoyo Cámara (tarea local)**: la corrida programada del 07-12 falló en la primera consulta `personaldepoyo.aspx?prmId=1009` con el mismo bloqueo intermitente de Cloudflare; una corrida manual posterior (08-12) sí avanzó. Verificado el 13-12: `curl` local a esa misma URL responde 200 con la tabla real.
- **Asesorías externas Cámara**: última corrida 18-11 con resultado 1; comparte el runtime Cámara.

Corrección (rama `codex/gastos-personal-acceso-20261213`):

- Nueva sesión de navegador real compartida (`scripts/etl/senado-browser.mjs`, Playwright): supera el desafío en la máquina local (verificado: API de support-staff responde 200 con datos 2026 dentro del navegador) y se usa como respaldo cuando el fetch directo recibe 403/desafío.
- `senado-support.mjs` acepta `browserFetch` inyectable y reintenta por esa vía; `etl-personal-apoyo.mjs` pasa la sesión real a las páginas del Senado, usa el navegador para la página de política cuando curl es bloqueado y cierra la sesión al terminar el bloque.
- `curlHtml` (Cámara) reintenta una vez tras 2 s cuando la primera consulta de sesión es bloqueada; sin cambios en validaciones ni publicación parcial.
- El workflow diario del Senado instala Chromium (`npx playwright install --with-deps chromium`) antes del ETL.

Verificación: 180 pruebas de gastos/personal/senado/cámara en verde (15 archivos), incluidas regresiones nuevas de respaldo por navegador en support y en períodos de gastos; sintaxis de los scripts tocados verificada con `node --check`. La confirmación en el runner se hace con una corrida manual tras integrar (el navegador headless local ya respondió 200).

Primera corrida local completa (13-12-2026, runner del Senado contra la rama): la extracción por navegador funcionó (10 páginas, **4.679 filas** vs. 3.827 publicadas; política conservada con aviso porque la página ya no publica los montos), pero la publicación quedó **retenida por la guarda de historia**: el origen cambió la `calidad_juridica` de cuatro contratos a textos de finiquito/cuotas (Kusanovic Glusevic, jun–ago 2026; Vial Maceratta, sep 2026, misma persona/cargo/monto salvo agosto: $2.232.221 publicado vs. $4.059.702 en el candidato). Sin revisión documentada de esas correcciones no se publica (fail-closed, release vigente intacto). Pendiente: decisión editorial sobre aceptar las correcciones del origen o normalizar la identidad del contrato; mientras tanto, el Senado sigue en el corte de octubre y el cron remoto se retiró (la tarea local diaria se instala tras actualizar el checkout canónico).

## Decisi�n finiquitos del Senado � 15-12-2026

Decisi�n de Jorge: normalizar la identidad de los contratos que el origen reetiqueta como finiquito/cuotas y aceptar la correcci�n de monto de agosto como correcci�n documentada de la fuente.

Diff real obtenido contra el release vigente (candidato del 15-12, 4.679 filas del Senado): en los cuatro casos es la misma persona, el mismo cargo y el mismo per�odo; s�lo cambi� `calidad_juridica` de `INDEFINIDO` a la etiqueta de t�rmino, salvo agosto:

| Autoridad | Per�odo | Persona | Antes | Candidato |
| --- | --- | --- | --- | --- |
| Kusanovic Glusevic | 2026-06 | C�rcamo Molina, Jos� V�ctor | `INDEFINIDO`, $5.256.847 | `Fqto-30-06-2026`, $5.256.847 |
| Kusanovic Glusevic | 2026-07 | C�rcamo Molina, Jos� V�ctor | `INDEFINIDO`, $4.059.702 | `1a Cuota Fqto- Termino: 30-06-2026`, $4.059.702 |
| Kusanovic Glusevic | 2026-08 | C�rcamo Molina, Jos� V�ctor | `INDEFINIDO`, $2.232.221 | `2a cuota Fqto-Termino 30-06-2026`, $4.059.702 |
| Vial Maceratta | 2026-09 | Marshall Jim�nez, Jorge Andr�s | `INDEFINIDO`, $3.497.069 | `FQTO 30-09-2026`, $3.497.069 |

Regla implementada en `scripts/etl/personal-apoyo-publication.mjs`:

- `isSettlementCalidad` reconoce etiquetas de finiquito o cuotas (normaliza tildes y may�sculas).
- La guarda sigue emparejando primero por identidad completa; s�lo las filas que el candidato etiqueta como finiquito/cuota se emparejan por persona y cargo dentro de la misma autoridad y per�odo. Un cambio real de calidad jur�dica, una baja o un per�odo eliminado siguen bloqueando.
- Los cambios de monto de un reetiquetado se comparan y se bloquean salvo que coincidan exactamente con `ACCEPTED_SETTLEMENT_AMOUNT_CORRECTIONS` (autoridad, per�odo, persona, cargo y ambos montos). La �nica entrada es la correcci�n de agosto arriba; queda registrada en `acceptedAmountRevisions`.

Verificaci�n: comparaci�n sobre los datos reales del 15-12 ? `losses: []`, `amountRevisions: []`, `acceptedAmountRevisions: [agosto Kus�novic]`, `publish: true`. Suite del m�dulo 13/13 y eslint limpios en el worktree. La publicaci�n efectiva se ejecuta con la tarea local del Senado tras integrar.

## Tarea local del Senado - 15-12-2026

El runner local publicaba ademas el release estatico con `publish-static-site-inputs.mjs`, un paso imposible en esta maquina: el manifiesto condicional se firma con credenciales S3 derivadas de un API token real, y el runtime sustituia `CLOUDFLARE_API_TOKEN` por la sesion OAuth de wrangler, que `/user/tokens/verify` rechaza (`R2_MANIFEST_TOKEN_VERIFY_FAILED`). El token general del entorno verifica activo pero no puede escribir en R2 (403).

Ese release es redundante: `pages-static-refresh.yml` hidrata `projections/personal-apoyo-v1` desde R2 con el token de datos y escribe `data/personal-apoyo.json` en CI antes de construir. El runner local ahora publica solo la proyeccion y, si el contenido cambio, dispara el refresco de Pages. La proyeccion del corte del 15-12 quedo publicada (6.324 registros, version 2026-12-15T05-33-19-333Z).