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
