# Entrega agrupada: fichas y buscador — 28-11-2026

## Autorización y alcance
Jorge solicita publicar las actualizaciones revisadas en local. Rama `codex/ficha-probidad-viajes-20261124`, base `origin/main` 3367d50a. Incluye los tres checkpoints locales que implementan Patrimonio e intereses, Viajes y Asesorías externas, el refinamiento visual, y la búsqueda de asesores con enlace al parlamentario contratante.

Se conserva la modificación local de AGENTS.md fuera de esta entrega. No se ejecutan ETL ni se modifica información remota. Los snapshots de las secciones nuevas ya forman parte de los checkpoints; los gastos, apoyo, dietas, votaciones y demás entradas de producción se recuperan mediante ui-only desde R2.

## Evidencia local reutilizada
- Fichas: 49 pruebas específicas, tipos/lint y recorridos de Senado/Diputados en escritorio/móvil documentados en tasks/fichas/presentacion-secciones-20261128.md.
- Buscador: 20 pruebas, tipos/lint y cinco consultas reales; ratón/teclado, móviles y otras fuentes desconectadas, en tasks/navegacion/buscador-asesores-20261128.md.

## Publicación
1. PR agrupado y controles de CI; no repetir extracciones ni build de producción local.
2. Pages ui-only con release-set verificado de R2 y preview.
3. Validar preview: fichas, vínculos de asesores, campos y períodos, identificación de código y datos.
4. Promover el mismo artefacto verde con pages-promote-artifact; esta solicitud autoriza el cutover.
5. Verificar dominio público, SHA, release y destinos. Registrar rollback exacto.

## Estado
En preparación. Completar PR, ejecuciones, SHA, release-set y despliegues tras su verificación.

## Corrección del control de arquitectura durante la publicación
El primer CI detectó que los checkpoints previos importaban snapshots de 3,7–21,9 MB desde módulos alcanzables por el cliente. No se relajó el límite de 200 KB: se separaron consultas puras y lecturas de servidor. Cada página ahora serializa sólo las declaraciones, viajes y asesorías del parlamentario consultado. Se conservan todos los archivos originales, fuentes, importes e historiales; no se reextrae información ni se cambia el almacenamiento remoto.

Las 107 pruebas de los módulos pasaron después del cambio; tres regresiones adicionales comparan las consultas limitadas con los datos del servidor y comprueban que no incorporen personas ajenas. Chrome móvil confirmó comparación, $99.498.788 de avalúos, $4.815.485 de viáticos y el proveedor de la ficha revisada. Sin errores de cliente. Se cancelaron únicamente las compilaciones anteriores de esta entrega para no producir artefactos descartables.

## Validación de cierre antes del artefacto final
El build y E2E del commit 11514665 pasaron (run 46168311015), y la preview UI-only 46168306534 también pasó, publicada en https://556ed8c9.cambiometro.pages.dev. CI global identificó dos expectativas obsoletas y el manejo explícito de filesystem: se corrigieron sin alterar datos ni relajar controles. Las 37 pruebas específicas de integración global, coherencia, aislamiento de ficha y fuentes del buscador pasaron. Se construirá el artefacto final sobre el commit que incluye estas correcciones para mantener código y artefacto exactamente identificados.
