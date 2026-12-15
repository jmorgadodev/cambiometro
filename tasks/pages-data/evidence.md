# Datos de Pages servidos desde R2 vía Worker — 13-12-2026

## Problema

El export de Pages superó el límite de 20.000 archivos del plan (20.122 en el build del 13-12) y Cloudflare rechazó tres despliegues seguidos. La causa estructural: los slices JSON de datos (`out/data/**`, ~5.900 archivos) viajan dentro del despliegue junto a las ~5.100 rutas HTML y sus `index.txt`.

## Diseño (costo cero, reversible por flags)

1. **Publicación**: el grupo `pages-slices` de `publish-static-site-inputs` incorpora los slices generados en `public/data/cruces/**` y `public/data/remuneraciones-38bis/**` al manifiesto estático existente (mismos mecanismos de checksum, presupuesto R2 y manifiesto condicional). Subidas grandes por cliente S3 con concurrencia acotada, solo archivos cambiados. Los objetos ya existen en el bucket bajo `projections/static-site-v1/releases/<id>/...`: no se duplica almacenamiento.
2. **Servicio**: el Worker público intercepta `GET /data/cruces/*` y `/data/remuneraciones-38bis/*` solo si `STATIC_DATA_FROM_R2=1`; resuelve la entrada en el manifiesto vigente (caché de 60 s por-isolate) y devuelve el objeto con `Cache-Control: immutable` (las keys son por release). Ante flag apagado o archivo ausente, delega siempre al asset de Pages (nunca 404 del Worker).
3. **Prune condicionado**: con `STATIC_DATA_PRUNE=1`, el prune elimina `out/data/cruces` y `out/data/remuneraciones-38bis` del export (el conteo total se imprime y falla si supera 20.000).

## Secuencia de corte (fuera de este PR)

1. Merge de este cambio (todo apagado por defecto: sin vars, comportamiento idéntico al actual).
2. `gh variable set STATIC_DATA_PUBLISH=1` + despacho de refresco de Pages: publica los slices a R2 (siguen también en Pages).
3. Flip de `STATIC_DATA_FROM_R2` a `1` en el Worker de producción (deploy/promoción del workflow del Worker) y verificación con `verify-prod-cruces` + fetch directo comparando checksums contra el manifiesto.
4. `gh variable set STATIC_DATA_PRUNE=1` + nuevo refresco: el export deja de incluir los slices (~1.100 archivos menos a la paginación actual; ~2.600 con la anterior).

Rollback en cualquier paso: variables en `0` + redespliegue; el handler con flag apagado delega al origen y Pages vuelve a servir los archivos.

## Verificación de este PR

- Pruebas del Worker: slice servido desde R2 con flag activo, delegación al origen sin entrada y 404 sin flag (rutas de API intactas).
- Pruebas del publicador: el grupo `pages-slices` expande solo los JSON de ambos directorios.
- Por defecto (flags en 0) ningún comportamiento cambia: el CI completo debe quedar verde sin pasos nuevos ejecutados.

## Pendiente tras el corte

Transferencias (`data/transferencias/**`, ~1.194 archivos) y `remuneraciones-unified` (~174) siguen en Pages; migrarlos es el mismo patrón cuando se quiera más margen. El conteo del prune se reporta en cada build como alerta temprana.

## Corte Paso 2 — avance 14-12-2026

1. **Publicación de slices (paso 2 de la secuencia)**: completada. El refresco 49200148111 publicó los slices pero su gate rechazó por pin desfasado —causa propia: el paso de slices reescribía el manifiesto entre el pin y el gate—; el PR #869 movió la publicación después del gate y el refresco automático 49234529831 cerró en verde publicando slices tras la promoción. Manifiesto vigente 07:57Z: 989 archivos, 783 entradas `public/data/**`.
2. **Staging del Worker**: verificado con el env preview (`STATIC_DATA_FROM_R2=1`, corrida 49239937350). `GET /data/cruces/manifest.json` y `GET /data/remuneraciones-38bis/history/index.json` responden 200 desde R2 con `Cache-Control: immutable` y SHA-256 idéntico al manifiesto.
3. **Flip productivo**: este PR pone `STATIC_DATA_FROM_R2=1` en el Worker de producción y reaplica las rutas `/data/cruces/*` y `/data/remuneraciones-38bis/*` en la promoción. Pendiente tras merge: promover la versión candidata y verificar en producción por fetch directo (checksum + headers) antes de activar el prune.
4. **Prune**: flip verificado en producción (fetch directo con checksum y headers); `STATIC_DATA_PRUNE=1` activo. Primer intento (49242871266): el export quedó en 17.484 archivos pero `verify-static-export` exigía el manifiesto de cruces dentro de `out/`; corregido para validar la coherencia desde `public/data/cruces` cuando hay prune (este PR), con reintento de refresco posterior.

## Migración transferencias + remuneraciones-unified — 14-12-2026

Por instrucción de Jorge se extiende el mismo patrón a `public/data/transferencias/**` y `public/data/remuneraciones-unified/**`: prefijos del Worker, rutas de zona y de promoción, grupo `pages-slices`, allowlist del manifiesto, prune del export y tolerancia E2E local acotada a esas rutas. Secuencia: merge → promover Worker (verificar contra fallback de Pages) → refresco de datos (publica slices tras el gate y despliega el export podado) → verificación por fetch directo con checksum contra el manifiesto. Rollback: revertir el flip de rutas/prefijos y `STATIC_DATA_PRUNE=0` con refresco.

## Hidratación estática incremental y en paralelo — 15-12-2026

La guardia de publicación falló dos veces el 15-12 (`STATIC_RELEASE_NOT_REFRESHED_AFTER_ETL` en Cámara y Votaciones Cámara): esperaba 30 min y el refresco tardaba ~52 min. Causa: el paso «Hidratar entradas estáticas completas desde R2» corría sin `--manifest-file`, por lo que `readExistingManifest()` devolvía `null` y descargaba las 2.432 entradas una por una aunque ya estuvieran restauradas desde la caché; cada entrada abre un proceso wrangler (~1,4 s), lo que sumaba casi una hora.

1. `hydrate-static-site-inputs.mjs` descarga con paralelismo acotado (`--concurrency`, por defecto 6; `STATIC_INPUT_CONCURRENCY`) usando un pool probado en `static-input-pool.test.mjs`, y reporta `downloaded`/`reused`.
2. `pages-static-refresh.yml` y `pages-ui-refresh.yml` pasan `--manifest-file .ci-data-version/static-site-manifest.json` también en el paso de hidratación en frío, de modo que los archivos restaurados desde caché se reutilizan y solo se descargan los cambiados.
3. `etl-publication-guard.yml` sube su presupuesto a 45 min de espera y 50 min de job como red de seguridad; con la hidratación incremental el refresco habitual vuelve a quedar bajo el umbral.

Rollback: revertir los tres archivos. El script mantiene el comportamiento serial si se pasa `--concurrency 1`.
