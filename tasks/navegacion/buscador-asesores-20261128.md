# Buscador de asesores — 28-11-2026

## Alcance local
La landing y /buscar ofrecían remuneraciones o fichas genéricas al consultar asesores, sin proyectar la relación explícita con el parlamentario. Se añade esa relación a ambos buscadores, conservando las otras categorías y los datos publicados.

Base local: codex/ficha-probidad-viajes-20261124; origin/main comprobado 3367d50a. No se modifica la navegación global, estilos, ETL, APIs, almacenamiento ni datasets.

## Archivos y dependencias
- lib/parliamentary-staff-search: búsqueda y proyección compacta, sólo nombres públicos y relaciones.
- lib/parliamentary-staff-search-data: servidor, reutiliza el bootstrap/particiones verificadas del explorador y las asesorías individuales ya mostradas en fichas. Verifica tamaño, SHA-256 y release; excluye miembros inexistentes y relaciones de comité sin parlamentario.
- HomeInlineSearch, SearchBar, SearchHub y app/buscar: entrega estática del índice al consumidor; ninguna extracción o consulta adicional en navegador.
- GlobalSearchPage y person-search-results: conserva cada contratante/componente como relación independiente, con prioridad sobre fichas genéricas.
- home-search-routing: evita perder personas distintas que llevan al mismo parlamentario.

## Aceptación
Personal de apoyo abre #seccion-asesores; asesorías externas abre #asesorias-externas. Búsqueda sin tildes y en distinto orden. Se conservan varios contratantes, se colapsan los meses repetidos y se muestra el último período publicado; una relación histórica no se etiqueta como contratación vigente. No se usa parecido de nombres para asignar al contratante.

## Verificación
Pendiente de cierre de navegador, pruebas, lint y tipos. Entrega únicamente local.

## Resultado y ejemplos comprobados
- Pedro Enrique Abarca Castro → Ana María Gazmuri, Personal de apoyo.
- Silvana Veliz → Enrique Lee, Personal de apoyo (móvil).
- Ximena Sepulveda → Francisco Huenchumilla, Asesorías externas.
- Astrid Abarzua → Fabián Ossandón y Patricio Briones, con sus períodos publicados por separado.
- Fundación Jaime Guzmán → varios parlamentarios, conservados sin sustituir uno por otro.
- La búsqueda rápida muestra hasta ocho resultados; la búsqueda completa permite consultar el conjunto de asociaciones y pagina sus grupos. No se limita a esos ocho.
- El índice derivado actual contiene 2338 asociaciones y pesa 175175 bytes sin comprimir; se entrega estáticamente, sin salarios, documentos, nuevos archivos de datos ni peticiones adicionales. Se renueva al construir la UI con sus entradas publicadas.

## Validación final
- 20 pruebas específicas aprobadas, ESLint aprobado y tsc --noEmit --incremental false aprobado. Sin build de publicación.
- Chrome: cinco consultas reales, tres recorridos completos hacia fichas y búsqueda completa con dos contratantes. Sin errores de cliente.
- Escritorio 1440 px y móvil 390 px: sin desbordes, nombres/contratantes legibles, Escape conserva la consulta, flecha abajo abre y enfoca, Enter llega a la ficha correcta.
- Con API y remuneraciones remotas desconectadas, ambos buscadores conservan las asociaciones y sus destinos.
- El contador completo ahora describe grupos de coincidencias, sin afirmar que cada relación corresponde a una persona distinta.
- Capturas y resultados: transparencia-app/artifacts/buscador-asesores-20261128/ (B).

## Higiene y Git
- A creados: proyección y búsqueda de relaciones, cargador de servidor, dos archivos de pruebas, CSS localizado y esta entrega. Modificados consumidores y agrupación de búsqueda, conservando el diseño global.
- B conservados: tres capturas finales y dos JSON de comprobación, útiles para reproducir esta entrega. Conservados todos los datos, trabajo previo y dependencias del servidor local.
- Sin ETL, datos, conexiones, paquetes, despliegues, commits ni push nuevos. No se generó un export estático. La caché Next en uso se conserva para seguir revisando local.
- Código nuevo y evidencia: aproximadamente 0.34 MB. Temporales propios inventariados: 13 archivos, 1.79 MB, a retirar tras verificar SHA-256. Registro: C:/Users/jorge/Backups/cambiometro/20261118-consolidacion/cleanup-20261128-buscador-asesores.
- Rama codex/ficha-probidad-viajes-20261124. Estado revisado; se conservan cambios locales previos:

```text
 M AGENTS.md
 M transparencia-app/app/buscar/page.tsx
 M transparencia-app/components/GlobalSearchPage.tsx
 M transparencia-app/components/HomeInlineSearch.tsx
 M transparencia-app/components/home/SearchBar.tsx
 M transparencia-app/components/home/SearchHub.tsx
 M transparencia-app/components/politico/AuthorityAsesorias.module.css
 M transparencia-app/components/politico/AuthorityAsesorias.tsx
 M transparencia-app/components/politico/AuthorityProbidad.module.css
 M transparencia-app/components/politico/AuthorityProbidad.tsx
 M transparencia-app/components/politico/AuthorityViajes.module.css
 M transparencia-app/components/politico/AuthorityViajes.tsx
 M transparencia-app/lib/home-search-routing.ts
 M transparencia-app/lib/lectura-cambiometro.test.ts
 M transparencia-app/lib/lectura-cambiometro.ts
 M transparencia-app/lib/panels-ficha.test.ts
 M transparencia-app/lib/panels-probidad.test.ts
 M transparencia-app/lib/panels-viajes-asesorias.test.ts
 M transparencia-app/lib/person-search-results.test.ts
 M transparencia-app/lib/person-search-results.ts
?? tasks/fichas/presentacion-secciones-20261128.md
?? tasks/navegacion/buscador-asesores-20261128.md
?? transparencia-app/components/HomeInlineSearch.module.css
?? transparencia-app/lib/ficha-probidad-presentacion.test.ts
?? transparencia-app/lib/ficha-probidad-presentacion.ts
?? transparencia-app/lib/lectura-asesorias.test.ts
?? transparencia-app/lib/lectura-asesorias.ts
?? transparencia-app/lib/lectura-viajes.test.ts
?? transparencia-app/lib/lectura-viajes.ts
?? transparencia-app/lib/panels-asesorias.test.ts
?? transparencia-app/lib/parliamentary-staff-search-data.test.ts
?? transparencia-app/lib/parliamentary-staff-search-data.ts
?? transparencia-app/lib/parliamentary-staff-search.test.ts
?? transparencia-app/lib/parliamentary-staff-search.ts
```

Limpieza realizada: 13 temporales propios eliminados con SHA-256 verificado. Sin temporales pendientes; código y evidencia final conservados.
