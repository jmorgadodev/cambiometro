import { createHash } from "node:crypto";

const DEFAULT_MINIMUMS = { diputados: 100, filasCamara: 500, oficinasSenado: 40, filasSenado: 500 };
const SPANISH_MONTHS = { enero: "01", febrero: "02", marzo: "03", abril: "04", mayo: "05", junio: "06", julio: "07", agosto: "08", septiembre: "09", octubre: "10", noviembre: "11", diciembre: "12" };

// Correcciones de monto ya documentadas del origen del Senado. El 08-2026 el
// origen publicó el finiquito de Cárcamo Molina con $2.232.221 y luego informó
// $4.059.702 para el mismo contrato reetiquetado (aprobado 15-12-2026;
// tasks/personal/evidence.md). La coincidencia es exacta: cualquier otro monto,
// persona, cargo, autoridad o período sigue bloqueando la publicación.
export const ACCEPTED_SETTLEMENT_AMOUNT_CORRECTIONS = [
  {
    authority: "KUSANOVIC GLUSEVIC ALEJANDRO",
    period: "2026-08",
    person: "CARCAMO MOLINA JOSE VICTOR",
    cargo: "JEFE (A) DE GABINETE Y CONDUCTOR",
    publishedAmount: 2232221,
    candidateAmount: 4059702,
  },
];

// El origen del Senado reetiqueta contratos vigentes como finiquito/cuotas sin
// cambiar la persona, el cargo ni el período. La etiqueta describe el término
// del contrato, no un contrato distinto: reconocerla evita confundir un
// reetiquetado con una pérdida de historia publicada.
export function isSettlementCalidad(value) {
  const normalized = String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /finiquito|fqto|cuota/.test(normalized);
}

function rowValues(row) {
  return row?.values ?? row ?? {};
}

function personLabel(row) {
  const values = rowValues(row);
  const parts = [values.apellido_paterno, values.apellido_materno, values.nombre].filter(Boolean).join(" ").trim();
  return parts || String(values.nombre ?? values.Asesor ?? "").trim();
}

function amountValue(row) {
  const values = rowValues(row);
  for (const key of ["monto", "Monto", "sueldo"]) if (Object.hasOwn(values, key)) return values[key];
  return null;
}

export function personalApoyoPeriodKey(period) {
  const normalized = String(period ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const match = normalized.match(/(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+(\d{4})/);
  return match ? `${match[2]}-${SPANISH_MONTHS[match[1]]}` : normalized;
}

export function isCamaraSupportMonthUnpublished(html = "") {
  const text = String(html)
    .replace(/<[^>]*>/g, " ")
    .replace(/&oacute;|&#243;|&#xF3;/gi, "ó")
    .replace(/&iacute;|&#237;|&#xED;/gi, "í")
    .replace(/&aacute;|&#225;|&#xE1;/gi, "á")
    .replace(/&eacute;|&#233;|&#xE9;/gi, "é")
    .replace(/&uacute;|&#250;|&#xFA;/gi, "ú")
    .replace(/&ntilde;|&#241;|&#xF1;/gi, "ñ")
    .replace(/&nbsp;/gi, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
  return text.includes("los datos de transparencia para el mes seleccionado no han sido publicados");
}

function transparencyPeriodKey(period) {
  const normalized = String(period ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const match = normalized.match(/(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\s+(\d{4})/);
  return match ? `${match[2]}-${SPANISH_MONTHS[match[1]]}` : normalized;
}

// La fecha de extracción y el orden no son nuevos pagos. Conserva duplicados,
// valores nulos/cero y todos los campos originales en la huella de contenido.
export function personalApoyoContentChecksum(dataset) {
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
    return value;
  }
  const content = { ...dataset };
  delete content.generado_en;
  if (content.asignacion_senado_2026) {
    // El HTML puede variar por sesión sin cambiar la regla extraída. No tocar
    // checksums de transferencias acreditadas ni el dataset/evidencia original.
    content.asignacion_senado_2026 = { ...content.asignacion_senado_2026 };
    delete content.asignacion_senado_2026.retrieved_at;
    delete content.asignacion_senado_2026.checksum_sha256;
  }
  return createHash("sha256").update(JSON.stringify(canonical(content))).digest("hex");
}

// Se comparan autoridades y meses, no sólo el total global de filas.
export function personalApoyoHistoryChanges(current, candidate, acceptedAmountCorrections = ACCEPTED_SETTLEMENT_AMOUNT_CORRECTIONS) {
  function groups(dataset) {
    const result = new Map();
    const add = (kind, authority, period, rows) => {
      const value = { kind, authority, period: personalApoyoPeriodKey(period || "sin-periodo"), rows: Array.isArray(rows) ? rows : [] };
      const key = JSON.stringify([value.kind, value.authority, value.period]);
      const previous = result.get(key);
      result.set(key, previous ? { ...value, rows: [...previous.rows, ...value.rows] } : value);
    };
    for (const [id, deputy] of Object.entries(dataset.diputados ?? {})) {
      const support = Object.entries(deputy.personal_apoyo_por_periodo ?? {});
      if (support.length) {
        for (const [period, entry] of support) if (["available", "empty_confirmed"].includes(entry?.status)) add("camara-support", id, period, entry.rows);
      } else if (Array.isArray(deputy.personal_apoyo)) add("camara-support", id, deputy.mes_personal, deputy.personal_apoyo);
      const section = deputy.transparencia_camara?.asesorias_externas;
      for (const entry of section?.periods ?? (section?.period ? [section] : [])) {
        if (["available", "empty_confirmed"].includes(entry?.status)) add("camara-advisories", id, entry.period, entry.rows);
      }
    }
    for (const [office, rows] of Object.entries(dataset.senadores ?? {})) {
      for (const row of rows) add("senado-support", office, row.periodo || (row.ano && row.mes ? `${row.ano}-${String(row.mes).padStart(2, "0")}` : "sin-periodo"), [row]);
    }
    return result;
  }
  const IDENTITY_FIELDS = ["Folio", "Asesor", "Diputado", "nombre", "apellido_paterno", "apellido_materno", "cargo", "tipo", "calidad_juridica", "inicio", "cese"];
  function contractKey(row, { ignoreCalidad = false } = {}) {
    const values = row.values ?? row;
    const identity = Object.fromEntries(IDENTITY_FIELDS.filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]));
    if (ignoreCalidad) delete identity.calidad_juridica;
    return personalApoyoContentChecksum(Object.keys(identity).length ? identity : row);
  }
  const before = groups(current); const after = groups(candidate);
  const losses = []; const revisions = []; const additions = []; const amountRevisions = []; const acceptedAmountRevisions = [];
  for (const [key, group] of before) {
    const next = after.get(key);
    const summary = { kind: group.kind, authority: group.authority, period: group.period, beforeRows: group.rows.length, afterRows: next?.rows.length ?? 0 };
    if (!next) { losses.push({ ...summary, reason: "published-period-removed" }); continue; }
    // Los contratos se emparejan por identidad completa; después, sólo las
    // filas que el origen reetiquetó como finiquito/cuota se emparejan por
    // persona y cargo dentro de la misma autoridad y período.
    const exact = new Map();
    for (const row of next.rows) {
      const identity = contractKey(row);
      exact.set(identity, [...(exact.get(identity) ?? []), row]);
    }
    const settlements = new Map();
    for (const row of next.rows) {
      if (!isSettlementCalidad(rowValues(row).calidad_juridica)) continue;
      const identity = contractKey(row, { ignoreCalidad: true });
      settlements.set(identity, [...(settlements.get(identity) ?? []), row]);
    }
    const matches = []; const pending = [];
    for (const row of group.rows) {
      const queue = exact.get(contractKey(row));
      if (queue?.length) matches.push({ before: row, after: queue.shift(), relabeled: false });
      else pending.push(row);
    }
    let missing = 0;
    for (const row of pending) {
      const queue = settlements.get(contractKey(row, { ignoreCalidad: true }));
      if (queue?.length) matches.push({ before: row, after: queue.shift(), relabeled: true });
      else missing++;
    }
    const amountKey = row => {
      const values = row.values ?? row;
      const amounts = Object.fromEntries(["sueldo", "monto", "Monto"].filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]));
      return JSON.stringify([contractKey(row), personalApoyoContentChecksum({ amounts })]);
    };
    const nextIdentities = new Set(next.rows.map(contractKey));
    const amounts = new Map();
    for (const row of next.rows) { const key = amountKey(row); amounts.set(key, (amounts.get(key) ?? 0) + 1); }
    let revisedAmounts = 0;
    for (const row of group.rows) {
      const key = amountKey(row); const remaining = amounts.get(key) ?? 0;
      if (remaining) amounts.set(key, remaining - 1);
      else if (nextIdentities.has(contractKey(row))) revisedAmounts++;
    }
    const settlementAmounts = matches.filter(match => match.relabeled).map(match => ({
      authority: group.authority,
      period: group.period,
      person: personLabel(match.before),
      cargo: rowValues(match.before).cargo ?? null,
      publishedAmount: amountValue(match.before),
      candidateAmount: amountValue(match.after),
    })).filter(detail => detail.publishedAmount !== null && detail.candidateAmount !== null && detail.publishedAmount !== detail.candidateAmount);
    const accepted = settlementAmounts.filter(detail => acceptedAmountCorrections.some(correction => correction.authority === detail.authority && correction.period === detail.period && correction.person === detail.person && correction.cargo === detail.cargo && correction.publishedAmount === detail.publishedAmount && correction.candidateAmount === detail.candidateAmount));
    const unexpected = settlementAmounts.filter(detail => !accepted.includes(detail));
    if (revisedAmounts || unexpected.length) amountRevisions.push({ ...summary, revisedAmounts: revisedAmounts + unexpected.length, ...(unexpected.length ? { details: unexpected } : {}) });
    acceptedAmountRevisions.push(...accepted);
    if (missing) losses.push({ ...summary, reason: "published-contracts-missing", missingContracts: missing });
    if (personalApoyoContentChecksum({ rows: group.rows }) !== personalApoyoContentChecksum({ rows: next.rows })) revisions.push(summary);
  }
  for (const [key, group] of after) if (!before.has(key)) additions.push({ kind: group.kind, authority: group.authority, period: group.period, rows: group.rows.length });
  return { losses, revisions, additions, amountRevisions, acceptedAmountRevisions, publishedGroups: before.size, candidateGroups: after.size };
}

export function shouldPublishPersonalApoyoCandidate(current, candidate, minimums = DEFAULT_MINIMUMS) {
  validatePersonalApoyoDataset(current, minimums);
  validatePersonalApoyoDataset(candidate, minimums);
  const changes = personalApoyoHistoryChanges(current, candidate);
  if (changes.losses.length) throw new Error(`PERSONAL_APOYO_PUBLISHED_HISTORY_LOSS: ${JSON.stringify(changes.losses)}`);
  if (changes.amountRevisions.length) throw new Error(`PERSONAL_APOYO_PUBLISHED_AMOUNTS_REVISED: ${JSON.stringify(changes.amountRevisions)}`);
  return personalApoyoContentChecksum(current) !== personalApoyoContentChecksum(candidate);
}

export function shouldRefreshPersonalApoyoPages({ contentChanged, staticChanged, pending }) {
  return Boolean(contentChanged || staticChanged || pending);
}

export function personalApoyoDatasetForStaticRelease(current, candidate, contentChanged) {
  return contentChanged ? candidate : current;
}

export function shouldReconcilePersonalApoyoStaticRelease({ contentChanged, pending }) {
  return Boolean(contentChanged || !pending);
}

export function parsePersonalApoyoStaticPublicationResult(output) {
  const match = String(output).match(/\{\s*"action"\s*:\s*"(?:published|unchanged)"[\s\S]*?\n\}/);
  if (!match) throw new Error("PERSONAL_APOYO_STATIC_PUBLICATION_RESULT_INVALID");
  return JSON.parse(match[0]);
}

export function shouldRefreshPersonalApoyo(jobs) {
  const steps = jobs.flatMap((job) => job.steps ?? []).filter((step) => step.name === "Publicar entrada estática validada para Pages");
  if (steps.length !== 1 || !["success", "skipped"].includes(steps[0].conclusion)) throw new Error("PERSONAL_APOYO_PUBLICATION_RESULT_INVALID");
  return steps[0].conclusion === "success";
}

export function mergePersonalApoyoDeputies(previous = {}, refreshed = {}) {
  const result = { ...previous };
  for (const [id, deputy] of Object.entries(refreshed)) {
    const prior = previous[id];
    const next = { ...deputy };
    const priorPeriods = { ...(prior?.personal_apoyo_por_periodo ?? {}) };
    if (!Object.keys(priorPeriods).length && prior?.mes_personal && Array.isArray(prior.personal_apoyo)) {
      priorPeriods[personalApoyoPeriodKey(prior.mes_personal)] = {
        periodo: prior.mes_personal,
        status: prior.personal_apoyo.length ? "available" : "empty_confirmed",
        rows: prior.personal_apoyo,
        retrieved_at: prior.retrieved_at ?? null,
      };
    }
    const incomingPeriods = { ...(deputy?.personal_apoyo_por_periodo ?? {}) };
    if (!Object.keys(incomingPeriods).length && deputy?.mes_personal && Array.isArray(deputy.personal_apoyo)) {
      incomingPeriods[personalApoyoPeriodKey(deputy.mes_personal)] = {
        periodo: deputy.mes_personal,
        status: deputy.personal_apoyo.length ? "available" : "empty_confirmed",
        rows: deputy.personal_apoyo,
        retrieved_at: deputy.retrieved_at ?? null,
      };
    }
    const mergedSupportPeriods = { ...priorPeriods };
    for (const [period, entry] of Object.entries(incomingPeriods)) {
      if (["available", "empty_confirmed"].includes(priorPeriods[period]?.status) && !["available", "empty_confirmed"].includes(entry?.status)) continue;
      mergedSupportPeriods[period] = entry;
    }
    if (Object.keys(mergedSupportPeriods).length) {
      next.personal_apoyo_por_periodo = Object.fromEntries(
        Object.entries(mergedSupportPeriods).sort(([left], [right]) => left.localeCompare(right)),
      );
      const latest = Object.values(next.personal_apoyo_por_periodo)
        .filter((period) => ["available", "empty_confirmed"].includes(period?.status))
        .sort((left, right) => personalApoyoPeriodKey(left.periodo).localeCompare(personalApoyoPeriodKey(right.periodo)))
        .at(-1);
      if (latest) {
        next.mes_personal = latest.periodo;
        next.personal_apoyo = latest.rows ?? [];
      }
    }
    if ((!deputy?.personal_apoyo || deputy.personal_apoyo.length === 0) && prior?.personal_apoyo?.length > 0) {
      if (!Object.keys(mergedSupportPeriods).length) {
        next.personal_apoyo = prior.personal_apoyo;
        next.mes_personal = prior.mes_personal ?? deputy.mes_personal;
      }
    }
    // Una respuesta parcial no borra campos oficiales ya publicados. Valores
    // presentes de una lectura nueva sí reemplazan los anteriores.
    if (prior?.ficha) {
      const ficha = { ...prior.ficha, ...(deputy?.ficha ?? {}) };
      for (const [field, value] of Object.entries(deputy?.ficha ?? {})) {
        if (value === null || value === undefined || value === "") ficha[field] = prior.ficha[field] ?? value;
        else if (Array.isArray(value) && value.length === 0 && Array.isArray(prior.ficha[field]) && prior.ficha[field].length > 0) ficha[field] = prior.ficha[field];
      }
      if (prior.ficha.redes || deputy?.ficha?.redes) {
        ficha.redes = { ...(prior.ficha.redes ?? {}), ...(deputy?.ficha?.redes ?? {}) };
      }
      if (!deputy?.ficha?.enlaces_publicos?.length && prior.ficha.enlaces_publicos?.length) ficha.enlaces_publicos = prior.ficha.enlaces_publicos;
      next.ficha = ficha;
    }
    if (prior?.transparencia_camara) {
      const currentCategories = deputy?.transparencia_camara ?? {};
      const mergedCategories = { ...prior.transparencia_camara };
      for (const [category, current] of Object.entries(currentCategories)) {
        if (["available", "empty_confirmed"].includes(current?.status)) {
          const previousCategory = prior.transparencia_camara[category];
          if (current.period || current.periods?.length) {
            const priorPeriods = previousCategory?.periods?.length
              ? previousCategory.periods
              : previousCategory?.period
                ? [{
                    period: previousCategory.period,
                    status: previousCategory.status,
                    rows: previousCategory.rows ?? [],
                    retrieved_at: previousCategory.retrieved_at,
                  }]
                : [];
            const currentPeriods = current.periods?.length
              ? current.periods
              : [{ period: current.period, status: current.status, rows: current.rows ?? [], retrieved_at: current.retrieved_at }];
            const byPeriod = new Map(priorPeriods.map((period) => [period.period, period]));
            for (const period of currentPeriods) {
              const prior = byPeriod.get(period.period);
              if (["available", "empty_confirmed"].includes(prior?.status) && !["available", "empty_confirmed"].includes(period?.status)) continue;
              byPeriod.set(period.period, period);
            }
            const periods = [...byPeriod.values()];
            periods.sort((left, right) => transparencyPeriodKey(left.period).localeCompare(transparencyPeriodKey(right.period)));
            mergedCategories[category] = { ...current, periods };
          } else {
            mergedCategories[category] = current;
          }
        }
      }
      next.transparencia_camara = mergedCategories;
    }
    result[id] = next;
  }
  return result;
}

/** Actualiza partido sólo por ID oficial de Cámara y conserva datos no entregados por Open Data. */
export function mergeCamaraOpenDataProfiles(dataset, profiles = {}) {
  const diputados = { ...(dataset?.diputados ?? {}) };
  for (const [id, profile] of Object.entries(profiles)) {
    const prior = diputados[id];
    if (!prior || !profile?.partido) continue;
    diputados[id] = {
      ...prior,
      ficha: {
        ...prior.ficha,
        partido: profile.partido,
        partido_fuente: profile.source_url,
      },
    };
  }
  return { ...dataset, diputados };
}

/** Completa sólo campos ausentes con perfiles oficiales capturados por ID; una extracción nueva prevalece. */
export function mergeCamaraOfficialProfiles(dataset, profiles = {}, sourceTemplate, retrievedAt) {
  const diputados = { ...(dataset?.diputados ?? {}) };
  for (const [id, profile] of Object.entries(profiles)) {
    const prior = diputados[id];
    if (!prior || !profile || typeof profile !== "object") continue;
    const ficha = { ...(prior.ficha ?? {}) };
    for (const field of [
      "comunas_distrito", "numero_distrito", "region", "periodo", "partido", "bancada",
      "sitio_web", "telefono", "email",
    ]) {
      const value = profile[field];
      if ((ficha[field] === null || ficha[field] === undefined || ficha[field] === "") && value !== null && value !== undefined && value !== "") {
        ficha[field] = value;
      }
    }
    if (profile.redes && typeof profile.redes === "object") {
      ficha.redes = { ...profile.redes, ...(ficha.redes ?? {}) };
    }
    if ((!Array.isArray(ficha.enlaces_publicos) || ficha.enlaces_publicos.length === 0)
      && Array.isArray(profile.enlaces_publicos) && profile.enlaces_publicos.length) {
      ficha.enlaces_publicos = profile.enlaces_publicos;
    }
    if ((!Array.isArray(ficha.periodos) || ficha.periodos.length === 0) && Array.isArray(profile.periodos) && profile.periodos.length) {
      ficha.periodos = profile.periodos;
    }
    const sourceUrl = String(sourceTemplate ?? "").replace("{id}", encodeURIComponent(id));
    if (sourceUrl && [
      "comunas_distrito", "numero_distrito", "region", "periodo", "partido", "bancada", "periodos",
      "sitio_web", "telefono", "email", "redes", "enlaces_publicos",
    ].some((field) => ficha[field] != null && ficha[field] !== "")) {
      ficha.perfil_fuente ??= sourceUrl;
      ficha.perfil_verificado_en = profile.verified_at ?? ficha.perfil_verificado_en ?? retrievedAt ?? null;
    }
    diputados[id] = { ...prior, ficha };
  }
  if (sourceTemplate) {
    for (const [id, deputy] of Object.entries(diputados)) {
      if (!deputy?.ficha) continue;
      const ficha = { ...deputy.ficha };
      ficha.perfil_fuente ??= String(sourceTemplate).replace("{id}", encodeURIComponent(id));
      if (profiles[id]) ficha.perfil_verificado_en = profiles[id].verified_at ?? ficha.perfil_verificado_en ?? retrievedAt ?? null;
      diputados[id] = { ...deputy, ficha };
    }
  }
  return { ...dataset, diputados };
}

export function assertUsableOfficialHtml(body, source = "official") {
  const text = String(body ?? "");
  const blocked = [
    /Attention Required!\s*\|\s*Cloudflare/i,
    /Please enable cookies/i,
    /Sorry, you have been blocked/i,
    /Why have I been blocked\?/i,
    /<title>\s*Just a moment\.\.\./i,
    /__cf_chl|cf-chl-widget|challenge-platform/i,
  ].some((pattern) => pattern.test(text));
  if (blocked) throw new Error(`PERSONAL_APOYO_SOURCE_BLOCKED: ${source}`);
  if (text.trim().length < 256) throw new Error(`PERSONAL_APOYO_SOURCE_EMPTY: ${source}`);
  return text;
}

export function assertUsableOfficialResponse(body, status, source = "official") {
  if (status === 403 || status === 429) throw new Error(`PERSONAL_APOYO_SOURCE_BLOCKED: ${source}`);
  if (!Number.isInteger(status) || status < 200 || status >= 300) {
    throw new Error(`PERSONAL_APOYO_SOURCE_HTTP_${status}: ${source}`);
  }
  return assertUsableOfficialHtml(body, source);
}

export function isCamaraAccessBlock(error) {
  return String(error?.message ?? "").startsWith("PERSONAL_APOYO_SOURCE_BLOCKED:");
}

export function validatePersonalApoyoDataset(dataset, minimums = DEFAULT_MINIMUMS) {
  if (!dataset || typeof dataset !== "object") throw new Error("PERSONAL_APOYO_INVALID");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(String(dataset.generado_en ?? ""))) {
    throw new Error("PERSONAL_APOYO_INVALID_GENERATED_AT");
  }
  const diputados = Object.values(dataset.diputados ?? {});
  const senadores = Object.values(dataset.senadores ?? {});
  const filasCamara = diputados.reduce((total, row) => total + (Array.isArray(row?.personal_apoyo) ? row.personal_apoyo.length : 0), 0);
  const filasSenado = senadores.reduce((total, rows) => total + (Array.isArray(rows) ? rows.length : 0), 0);
  if (filasCamara + filasSenado === 0) throw new Error("PERSONAL_APOYO_EMPTY");
  const counts = { diputados: diputados.length, filasCamara, oficinasSenado: senadores.length, filasSenado };
  for (const [key, minimum] of Object.entries(minimums)) {
    if (counts[key] < minimum) throw new Error(`PERSONAL_APOYO_COUNT_BELOW_MINIMUM: ${key}=${counts[key]} < ${minimum}`);
  }
  const serialized = JSON.stringify(dataset);
  if (/"(?:rut|run|domicilio|direccion_particular)"\s*:/i.test(serialized)) {
    throw new Error("PERSONAL_APOYO_PRIVATE_FIELD");
  }
  return {
    ...counts,
    recordCount: filasCamara + filasSenado,
  };
}

export function splitPersonalApoyoJson(json, chunkSize = 80_000) {
  if (typeof json !== "string" || json.length === 0) throw new Error("PERSONAL_APOYO_EMPTY_JSON");
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new Error("PERSONAL_APOYO_INVALID_CHUNK_SIZE");
  const chunks = [];
  for (let offset = 0; offset < json.length; offset += chunkSize) chunks.push(json.slice(offset, offset + chunkSize));
  return chunks;
}
