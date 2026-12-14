function normalized(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(?:ilustre|i)\.?\s+/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function aliasesFor(comuna) {
  const name = normalized(comuna.nombre_comuna);
  const compactName = name.replace(/\s+/g, "");
  return [
    `municipalidad de ${name}`,
    `municipalidad ${name}`,
    `municipio de ${name}`,
    `municipio ${name}`,
    `municipalidad de ${compactName}`,
    `municipalidad ${compactName}`,
    // Corporaciones municipales de educación y salud: reportan su personal
    // al CPLT bajo el nombre de la corporación, no de la municipalidad
    // (p. ej. Corporación de Educación y Salud de Las Condes).
    `corporacion de educacion y salud de ${name}`,
    `corporacion de educacion y salud ${name}`,
    `corporacion de educacion y salud de ${compactName}`,
    `corporacion municipal de ${name}`,
    // Corporaciones de desarrollo social: el alcance municipal las acepta
    // (`corporacion de desarrollo social`), pero sin alias un nombre como
    // "Corporación de Desarrollo Social de la Municipalidad de Independencia"
    // contiene "municipalidad" y el stream abortaba al final con
    // CPLT_UNKNOWN_MUNICIPALITIES tras procesar el CSV completo.
    `corporacion de desarrollo social de ${name}`,
    `corporacion de desarrollo social de la municipalidad de ${name}`,
    `corporacion de desarrollo social ${name}`,
    `corporacion municipal de desarrollo social de ${name}`,
    `corporacion municipal de desarrollo social de la municipalidad de ${name}`,
  ];
}

export function createMunicipalityRegistry(communes) {
  if (!Array.isArray(communes) || communes.length !== 346) {
    throw new Error(`MUNICIPALITY_CATALOG_INVALID: se esperaban 346 comunas y se recibieron ${communes?.length ?? 0}`);
  }

  const aliases = new Map();
  for (const commune of communes) {
    if (!commune.tiene_municipalidad_propia) continue;
    for (const alias of aliasesFor(commune)) aliases.set(alias, commune.id);
  }

  aliases.set("municipalidad de cabo de hornos y antartica", "muni-cabodehornos");
  aliases.set("municipalidad cabo de hornos y antartica", "muni-cabodehornos");
  aliases.set("municipalidad de navarino", "muni-cabodehornos");
  aliases.set("municipalidad de paihuano", "muni-paihuano");
  aliases.set("municipalidad de la calera", "muni-lacalera");
  aliases.set("municipalidad de marchigue", "muni-marchigue");
  aliases.set("municipalidad de marchige", "muni-marchigue");
  aliases.set("municipalidad de llay llay", "muni-llayllay");
  aliases.set("municipalidad de puerto natales", "muni-natales");
  aliases.set("municipalidad de trehuaco", "muni-treguaco");
  aliases.set("municipalidad de rapa nui", "muni-isladepascua");
  aliases.set("municipalidad de isla de pascua rapa nui", "muni-isladepascua");
  aliases.set("municipalidad de san vicente de tagua tagua", "muni-sanvicente");
  // Corporaciones que concentran la dotación comunal bajo nombre propio
  // (verificadas en la cobertura CPLT publicada: sin alias quedan como
  // organismo central `org-*` y la ficha comunal aparece sin personal).
  aliases.set("corporacion municipal deportiva cultural y de fomento productivo de alto hospicio", "muni-altohospicio");
  aliases.set("corporacion municipal deportiva cultural y de fomento productivo alto hospicio", "muni-altohospicio");
  aliases.set("corporacion municipal de desarrollo social de calama comdes", "muni-calama");
  aliases.set("corporacion de educacion salud y atencion de menores chonchi chiloe", "muni-chonchi");

  return {
    resolve(officialName) {
      const key = normalized(officialName);
      const keyWithoutParentheticalAlias = key.replace(/\s+\([^)]*\)$/, "").trim();
      const known = aliases.get(key) ?? aliases.get(keyWithoutParentheticalAlias);
      if (known) return known;
      if (/\bmunicipalidad\b|\bmunicipio\b/.test(key)) {
        throw new Error(`CPLT_UNKNOWN_MUNICIPALITY: ${officialName}`);
      }
      return null;
    },
  };
}
