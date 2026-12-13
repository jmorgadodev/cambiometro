/**
 * Votaciones de sala del Senado — connector ETL.
 *
 * Fuentes oficiales publicadas por el Senado de la República:
 * - Listado de sesiones:   https://tramitacion.senado.cl/wspublico/sesiones.php?legislatura=N (XML)
 * - Votaciones por sesión: https://web-back.senado.cl/api/votes?id_sesion=SID (JSON, voto individual)
 * - Asistencia por sesión: https://web-back.senado.cl/api/sessions/attendance?id_sesion=SID (JSON)
 *
 * El API entrega votos explícitos (SI/NO/ABSTENCION/PAREO/NP). El estado "No Vota" adicional
 * sólo se deriva si la fuente oficial entrega el padrón de asistencia de esa sesión. Si el padrón
 * falla, se conservan los votos publicados y se marca su cobertura como parcial; nunca se deduce
 * ausencia ni presencia a partir de la falta de una fila.
 */

const SESIONES_URL = "https://tramitacion.senado.cl/wspublico/sesiones.php";
const API_BASE = "https://web-back.senado.cl";
const USER_AGENT = "Cambiometro-ETL/1.0 (+https://cambiometro.impulsacv.cl)";
const REQUEST_TIMEOUT_MS = 30_000;

const MESES = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
  julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};

export const OPCION_POR_SELECCION = {
  SI: "Afirmativo",
  NO: "En Contra",
  ABS: "Abstención",
  PAREO: "Pareo",
  NP: "No Vota",
};

export function parseOfficialDate(rawValue) {
  const value = String(rawValue ?? "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = value.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
}

function fechaDesdeSesion(inicioRaw) {
  // "Miércoles 5 de Agosto de 2026 16:16" → 2026-08-05
  const match = String(inicioRaw ?? "").match(/(\d{1,2}) de ([^ ]+) de (\d{4})/i);
  if (!match) return "";
  const month = MESES[match[2].toLocaleLowerCase("es-CL")];
  if (!month) return "";
  return `${match[3]}-${String(month).padStart(2, "0")}-${String(Number(match[1])).padStart(2, "0")}`;
}

function parseSessionList(xml, desde) {
  const sessionPattern = /<sesion>([\s\S]*?)<\/sesion>/g;
  const sessions = [];
  let match;
  while ((match = sessionPattern.exec(xml)) !== null) {
    const tag = (name) => match[1].match(new RegExp(`<${name}>(.*?)</${name}>`, "s"))?.[1]?.trim() ?? "";
    const id = tag("SESIID");
    if (!id) continue;
    const fecha = fechaDesdeSesion(tag("FECHAINICIO"));
    if (!fecha || fecha < desde) continue;
    sessions.push({ id, numero: tag("NUMERO") || null, fecha });
  }
  return sessions.sort((a, b) => a.fecha.localeCompare(b.fecha));
}

async function fetchJson(url, intentos = 3, browserTextFetch = null) {
  for (let intento = 1; intento <= intentos; intento += 1) {
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (browserTextFetch && (response.status === 403 || response.status === 429)) {
        const viaBrowser = await browserTextFetch(url).catch(() => null);
        if (viaBrowser && viaBrowser.status >= 200 && viaBrowser.status < 300) {
          try {
            return JSON.parse(viaBrowser.body);
          } catch {
            throw new Error("SENADO_VOTES_INVALID_JSON_VIA_BROWSER");
          }
        }
      }
      if (!response.ok) throw new Error(`HTTP ${response.status} → ${url}`);
      return response.json();
    } catch (error) {
      if (intento === intentos) throw error;
      await new Promise((resolve) => setTimeout(resolve, 3000 * intento));
    }
  }
}

async function fetchVotacionesDeSesion(sesionId, browserTextFetch = null) {
  const payload = await fetchJson(`${API_BASE}/api/votes?id_sesion=${encodeURIComponent(sesionId)}&limit=100`, 3, browserTextFetch);
  // Official special sessions without votes return an empty string and total 0.
  if (payload?.status === "ok" && payload?.data?.total === 0 && payload.data.data === "") return [];
  if (!Array.isArray(payload?.data?.data)) throw new Error("SENADO_VOTES_SCHEMA");
  if (Number.isSafeInteger(Number(payload.data.total)) && Number(payload.data.total) > payload.data.data.length) {
    throw new Error("SENADO_VOTES_PAGE_INCOMPLETE");
  }
  return payload.data.data;
}

async function fetchAsistenciaDeSesion(sesionId, browserTextFetch = null) {
  const payload = await fetchJson(`${API_BASE}/api/sessions/attendance?id_sesion=${encodeURIComponent(sesionId)}`, 3, browserTextFetch);
  if (!Array.isArray(payload?.data?.DATA)) throw new Error("SENADO_ATTENDANCE_SCHEMA");
  return payload.data.DATA;
}

function fullName(member) {
  return [member.NOMBRE, member.APELLIDO_PATERNO, member.APELLIDO_MATERNO]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function memberId(member) {
  return String(member.ID_PARLAMENTARIO ?? member.PARLID ?? member.UUID ?? "");
}

export function attendedSession(member) {
  return String(member.ASISTENCIA ?? "").trim().toLocaleLowerCase("es-CL") === "asiste";
}

function buildVoto(member, opcion) {
  return {
    id: memberId(member),
    nombre: fullName(member),
    opcion_valor: opcion,
    opcion: OPCION_POR_SELECCION[opcion] ?? opcion,
  };
}

/**
 * Descarga todas las votaciones de la legislatura indicada desde `desde` (YYYY-MM-DD)
 * hasta `to` (YYYY-MM-DD, inclusive), conservando los votos publicados aunque falte asistencia.
 */
export async function fetchVotacionesSenado({ legislatura = 374, desde, to, existingVoteIds = [], browserTextFetch = null }) {
  const sesionesUrl = `${SESIONES_URL}?legislatura=${encodeURIComponent(legislatura)}`;
  const response = await fetch(sesionesUrl, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  let xml;
  if (!response.ok && browserTextFetch && (response.status === 403 || response.status === 429)) {
    const viaBrowser = await browserTextFetch(sesionesUrl).catch(() => null);
    if (!viaBrowser || viaBrowser.status < 200 || viaBrowser.status >= 300) {
      throw new Error(`Sesiones del Senado HTTP ${response.status}`);
    }
    xml = viaBrowser.body;
  } else {
    if (!response.ok) throw new Error(`Sesiones del Senado HTTP ${response.status}`);
    xml = await response.text();
  }
  if (!/<sesiones\b[^>]*>[\s\S]*<\/sesiones>/.test(xml)) throw new Error("SENADO_SESSION_SCHEMA");
  const sessions = parseSessionList(xml, desde);
  const seen = new Set();
  const existing = new Set(existingVoteIds.map((id) => String(id)));
  const votes = [];
  const failures = [];

  for (const session of sessions) {
    if (session.fecha > (to ?? "9999-12-31")) continue;
    try {
      const votaciones = await fetchVotacionesDeSesion(session.id, browserTextFetch);
      if (!votaciones.length) continue;

      // The ETL runs with an overlap window. If every vote in a session already
      // exists in the hydrated release, an attendance-only outage must not make
      // that already-published session look incomplete or block newer sessions.
      const sessionVoteIds = votaciones.map((vote) => String(vote?.ID_VOTACION ?? "")).filter(Boolean);
      if (sessionVoteIds.length && sessionVoteIds.every((id) => existing.has(id))) continue;

      let asistencia = [];
      let nominalCompleteness = "reported_votes_only";
      try {
        const roster = await fetchAsistenciaDeSesion(session.id, browserTextFetch);
        const hasIdentifiedRoster = roster.length > 0 && roster.every((member) => memberId(member) && fullName(member));
        if (hasIdentifiedRoster) {
          asistencia = roster;
          nominalCompleteness = "attendance_roster_available";
        }
      } catch (error) {
        console.warn(`[etl] senado_votaciones: padrón de asistencia no disponible para sesión ${session.id}; se conservan sólo votos explícitos (${String(error).slice(0, 80)})`);
      }
      if (nominalCompleteness === "reported_votes_only") {
        console.warn(`[etl] senado_votaciones: sesión ${session.id} sin padrón de asistencia; no se infiere "No Vota"`);
      }
      const asistentes = asistencia
        .filter(attendedSession)
        .map((member) => memberId(member));
      for (const votacion of votaciones) {
        const id = Number(votacion.ID_VOTACION);
        const fecha = parseOfficialDate(String(votacion.FECHA_VOTACION ?? "")) || session.fecha;
        if (fecha < desde || fecha > (to ?? "9999-12-31")) continue;
        if (seen.has(id)) continue;
        seen.add(id);

        const votos = [];
        for (const opcion of ["SI", "NO", "ABS", "PAREO", "NP"]) {
          const miembros = votacion.VOTACIONES?.[opcion];
          if (!Array.isArray(miembros)) continue;
          for (const member of miembros) {
            votos.push(buildVoto(member, opcion));
          }
        }
        const votantesIds = new Set(votos.map((voto) => voto.id));
        const asistenciaPorId = new Map(
          asistencia.filter(attendedSession).map((member) => [memberId(member), member])
        );
        for (const memberId of asistentes) {
          if (!votantesIds.has(memberId) && asistenciaPorId.has(memberId)) {
            votos.push(buildVoto(asistenciaPorId.get(memberId), "NP"));
          }
        }

        const totalSi = Number(votacion.SI ?? 0);
        const totalNo = Number(votacion.NO ?? 0);
        votes.push({
          id: `sen-vot-${id}`,
          votacion_id: String(id),
          descripcion: String(votacion.TEMA ?? "").trim() || "Votación en sala del Senado",
          fecha,
          fecha_original: String(votacion.FECHA_VOTACION ?? ""),
          total_si: String(totalSi),
          total_no: String(totalNo),
          total_abstencion: String(Number(votacion.ABS ?? 0)),
          total_dispensado: String(Number(votacion.PAREO ?? 0)),
          quorum: String(votacion.QUORUM ?? "").trim() || null,
          resultado: totalSi > totalNo ? "Aprobado" : totalNo > totalSi ? "Rechazado" : "Empate",
          tipo: "Votación en sala",
          boletin: String(votacion.BOLETIN ?? "").trim() || null,
          votos,
          nominal_completeness: nominalCompleteness,
          url: `https://www.senado.cl/actividad-legislativa/sala-de-sesiones/sesiones-de-sala/${session.id}`,
          fuente:
            "Senado de la República · web-back.senado.cl (API votaciones y asistencia, legislatura 374)",
        });
      }
    } catch (error) {
      console.warn(`[etl] senado_votaciones: sesión ${session.id} (${session.fecha}) omitida: ${String(error).slice(0, 100)}`);
      failures.push(session.id);
    }
  }
  if (failures.length) throw new Error(`SENADO_SESSION_INCOMPLETE:${failures.join(",")}`);
  return votes.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.votacion_id.localeCompare(b.votacion_id));
}
