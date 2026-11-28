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
