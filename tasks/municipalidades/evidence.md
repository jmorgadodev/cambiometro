# Municipalidades: habilitación — 13-12-2026

Punto revisado en editorial (`COORDINACION-CODEX-ANTIGRAVITY.md`): Chile tiene **346 comunas** pero **345 municipalidades**, porque la Municipalidad de Cabo de Hornos administra también la comuna de Antártica. Redacción editorial acordada: *"345 municipalidades que administran las 346 comunas del país"*.

## Cambio

- `config/construction-modules.json`: Municipalidades sale del catálogo de construcción (13 áreas restantes). Header, footer, avisos y headers/robots SEO se derivan de ese catálogo, por lo que la salida es automática y consistente.
- `lib/site-modules.ts`: Municipalidades entra a `ACTIVE_MODULES` (séptima área activa, al final del menú).
- `app/municipalidades/layout.tsx`: eliminado. La sección ya no muestra el aviso de construcción ni hereda `noindex`; el contenido funcional (explorador SINIM/CPLT/alcaldes, fichas por comuna) es el mismo que ya se servía bajo el aviso.
- Sitemap: la generación excluye rutas de construcción vía `isConstructionRoute`, así que el índice y las 346 fichas entran al sitemap en el próximo build sin tocar datos.
- Copy 345/346: metadato y encabezados del directorio dicen ahora "345 municipalidades que administran las 346 comunas". La cobertura parcial sigue visible en la página (nóminas publicadas / sin datos / territorio no aplicable); habilitar no certifica la calidad CPLT pendiente (duplicados/calidad municipal sigue en seguimiento en `tasks/todo.md`).

## Verificación

- Pruebas dirigidas en verde: site-modules, seo-publication-scope, detail-html-guard, defensible-pages, municipal-alcaldia, municipal-payroll-provenance, fixtures de municipalidades, header, prelaunch, data-observatory, coherencia-global y notas contextuales (56 pruebas en la última corrida acotada, más las de los archivos anteriores).
- Types (`tsc --noEmit`) limpio; eslint de archivos tocados sin errores nuevos.
- El build estático completo y la verificación en navegador se confirman en el CI del PR y tras el refresco de Pages posterior al merge (la evidencia de producción se anota al cerrar la entrega).

## Recuperación

Reincorporar la entrada al catálogo de construcción y el layout restaura aviso/noindex sin tocar datos ni URLs.
