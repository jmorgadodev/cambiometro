import { declaracionesParaPolitico } from "@/lib/ficha-probidad";
import { viajesParaPolitico, fuentesViajes } from "@/lib/ficha-viajes";
import { asesoriasParaPolitico, fuentesAsesorias } from "@/lib/ficha-asesorias";
import SourceLink from "@/components/data/SourceLink";

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  POLITICOS_SEED,
  PARTIDOS_SEED,
} from "@/lib/seed-politicos";
import {
  getPoliticoByIdOrSlug,
  getPoliticoSlug,
} from "@/lib/politico-slugs";
import { createPoliticoSeoMetadata } from "@/lib/politico-seo-metadata";

export async function generateStaticParams() {
  return POLITICOS_SEED.map((pol) => ({
    id: getPoliticoSlug(pol),
  }));
}
import {
  getVotacionesParaPolitico,
  getGastosParaPolitico,
  diputadoIdParaPolitico,
} from "@/lib/data-source";
import { FUENTE_REMUNERACIONES, remuneracionParaPolitico } from "@/lib/remuneraciones";
import {
  buildParliamentCostPeriods,
  externalAdvisoryAmountsByPeriod,
  selectDefaultParliamentCostPeriod,
} from "@/lib/parliamentary-cost-periods";
import { formatPublishedMonth, latestPublishedPeriod, parseSpanishMonthPeriod } from "@/lib/month-periods";
import { servelParaPolitico } from "@/lib/servel";
import { getDipParaPolitico } from "@/lib/politico-dip";
import GastosMensuales from "./gastos-mensuales";
import {
  camaraHistoricalTransparencyForPolitician,
  personalApoyoParaDiputado,
  personalApoyoParaSenador,
} from "@/lib/personal-apoyo";
import { procesarGastosPolitico } from "@/lib/gastos-operacionales";
import { edadEnAnos } from "@/lib/format";
import type { VotacionFila } from "@/components/VotacionesHistorial";
import PoliticoScoreHeader, { PoliticoActivityMetrics, type PoliticoHeaderData } from "@/components/PoliticoScoreHeader";
import PersonalApoyoMensual from "@/components/PersonalApoyoMensual";
import nextDynamic from "next/dynamic";
import { SupportProjectBanner } from "@/components/SupportProjectLink";
import type { ReactNode } from "react";
import AuthorityProfile from "@/components/politico/AuthorityProfile";
import { AuthorityProfileSummary, AuthorityProfileSources } from "@/components/politico/AuthorityProfileSummary";
import { authoritySections, latestProfileAmount } from "@/lib/authority-profile";
import AuthorityProbidad from "@/components/politico/AuthorityProbidad";
import AuthorityViajes from "@/components/politico/AuthorityViajes";
import AuthorityAsesorias from "@/components/politico/AuthorityAsesorias";
import { currentParliamentaryPeriod } from "@/lib/politico-current-period";
import { summarizeVerifiedNominalVotes } from "@/lib/vote-publication-integrity";

const VotacionesHistorial = nextDynamic(() => import("@/components/VotacionesHistorial"), {
  loading: () => <div style={{ padding: "2rem", textAlign: "center", color: "var(--text-3)" }}>Cargando historial de votaciones...</div>,
});

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const pol = getPoliticoByIdOrSlug(id);
  if (!pol) return { title: "Político no encontrado" };

  const canonicalSlug = getPoliticoSlug(pol);
  const ogImage = `https://cambiometro.impulsacv.cl/api/og/${pol.id}`;

  return createPoliticoSeoMetadata({
    name: pol.nombre_completo,
    canonicalSlug,
    ogImage,
  });
}

/* ─── PÁGINA DE PERFIL ─────────────────────────────────────────────────── */
export default async function PoliticoPage({ params }: Props) {
  const { id } = await params;
  const pol = getPoliticoByIdOrSlug(id);
  if (!pol) notFound();

  const canonicalSlug = getPoliticoSlug(pol);

  const partido = PARTIDOS_SEED.find((p) => p.id === pol.partido_id);
  
  const gastos = getGastosParaPolitico(pol);
  const rawVotaciones = getVotacionesParaPolitico(pol);
  const nominalIndicatorsInReview = rawVotaciones.some((item) => item.voto.opcion === "En revisión");

  // Deduplicación estricta de votaciones
  const seenVoteKeys = new Set<string>();
  const votaciones = rawVotaciones.filter(({ votacion }) => {
    if (votacion.id) {
      if (seenVoteKeys.has(`id:${votacion.id}`)) return false;
      seenVoteKeys.add(`id:${votacion.id}`);
    }
    return true;
  });

  const remuneracion = await remuneracionParaPolitico(pol.nombre_completo);
  const currentPeriod = currentParliamentaryPeriod(pol.militancias);
  const apoyoDiputado = pol.cargo === "Diputado" ? await personalApoyoParaDiputado(diputadoIdParaPolitico(pol)) : null;
  const camaraHistoricalTransparency = pol.cargo === "Senador" ? camaraHistoricalTransparencyForPolitician(pol.nombre_completo) : null;
  const apoyoSenador = pol.cargo === "Senador" ? await personalApoyoParaSenador(pol.nombre_completo) : null;
  const companerosPartido = POLITICOS_SEED.filter((p) => p.partido_id === pol.partido_id && p.id !== pol.id);

  const votacionesFila: VotacionFila[] = votaciones.map(({ votacion, voto }) => {
    // Calcular consenso del partido
    let consensoPartido: string | null = null;
    let esRebelde = false;
    
    if (companerosPartido.length > 0 && votacion.votos && Array.isArray(votacion.votos)) {
      const votosPartido = (votacion.votos as { nombre: string, opcion: string }[]).filter(v => 
        companerosPartido.some(cp => {
           const normVoto = (v.nombre || "").toLowerCase();
           const normBancada = (cp.nombre_completo || "").toLowerCase();
           return normVoto.includes(normBancada) || normBancada.includes(normVoto);
        })
      );
      
      if (votosPartido.length > 0) {
        const conteo: Record<string, number> = {};
        for (const vp of votosPartido) {
          conteo[vp.opcion] = (conteo[vp.opcion] || 0) + 1;
        }
        let maxOpcion = "";
        let maxVotos = -1;
        for (const [opc, cant] of Object.entries(conteo)) {
          if (cant > maxVotos && opc !== "No Vota" && opc !== "Dispensado" && opc !== "Pareo") {
            maxVotos = cant;
            maxOpcion = opc;
          }
        }
        
        if (maxVotos > 0) {
          consensoPartido = maxOpcion;
          if (voto.opcion !== "En revisión" && voto.opcion !== "No Vota" && voto.opcion !== "Dispensado" && voto.opcion !== "Pareo" && voto.opcion !== consensoPartido) {
            esRebelde = true;
          }
        }
      }
    }

    return {
      id: votacion.id,
      fecha: votacion.fecha ?? "",
      descripcion: votacion.descripcion ?? "Votación en sala",
      quorum: votacion.quorum ?? null,
      resultado: votacion.resultado ?? null,
      tipo: votacion.tipo ?? null,
      boletin: (votacion as { boletin?: string }).boletin ?? null,
      tramite: (votacion as { tramite?: string | null }).tramite ?? null,
      informe: (votacion as { informe?: string | null }).informe ?? null,
      url_tramitacion: (votacion as { url_tramitacion?: string | null }).url_tramitacion ?? null,
      total_si: votacion.total_si,
      total_no: votacion.total_no,
      total_abstencion: votacion.total_abstencion,
      total_asistencia: (votacion as { total_asistencia?: string }).total_asistencia ?? undefined,
      nominal_completeness: (votacion as { nominal_completeness?: string }).nominal_completeness ?? undefined,
      asistencia_disponible: (votacion as { asistencia_disponible?: boolean }).asistencia_disponible ?? undefined,
      url: votacion.url,
      opcion: voto.opcion,
      esRebelde,
      consensoPartido,
    };
  });

  const formatCLP = (amount: number) =>
    new Intl.NumberFormat("es-CL", {
      style: "currency",
      currency: "CLP",
      maximumFractionDigits: 0,
    }).format(amount);

  const {
    meses: mesesGastos,
    totalAcumulado: gastosTotales,
    periodos: periodosGastos,
    ultimoPeriodo: ultimoPeriodoGastos,
  } = procesarGastosPolitico(gastos);
  const candidatoServel = servelParaPolitico(pol.nombre_completo);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Person",
    name: pol.nombre_completo,
    jobTitle: pol.cargo,
    memberOf: {
      "@type": "Organization",
      name: partido?.nombre ?? "Independiente",
    },
    url: `https://cambiometro.impulsacv.cl/politico/${canonicalSlug}`,
    image: pol.foto_url ?? `https://cambiometro.impulsacv.cl/api/og/${pol.id}`,
  };

  // ── Métricas Reales de Asistencia y Catálogo de Alertas ──
  const totalSesiones = votaciones.length;
  const verifiedVoteSummary = summarizeVerifiedNominalVotes(votaciones.map((vote) => vote.voto.opcion));
  const pctEmitioVoto = verifiedVoteSummary.pctEmitted;

  const rawCamaraMonth = apoyoDiputado?.diputado?.mes_personal?.trim() ?? "";
  const camaraMonth = parseSpanishMonthPeriod(rawCamaraMonth);
  const periodosPersonal = pol.cargo === "Senador"
    ? [...new Set(apoyoSenador?.registros.map((record) => record.periodo).filter(Boolean) ?? [])].sort()
    : [...new Set([
      ...Object.keys(apoyoDiputado?.diputado?.personal_apoyo_por_periodo ?? {}),
      ...(camaraMonth ? [camaraMonth] : []),
    ])].sort();
  const mesesDisponiblesPersonal = periodosPersonal.map((periodo) => ({ periodo, etiqueta: formatPublishedMonth(periodo) }));
  const ultimoPeriodoPersonal = pol.cargo === "Senador"
    ? latestPublishedPeriod(periodosPersonal)
    : latestPublishedPeriod([
      ...Object.entries(apoyoDiputado?.diputado?.personal_apoyo_por_periodo ?? {})
        .filter(([, period]) => period.status === "available" || period.status === "empty_confirmed")
        .map(([period]) => period),
      ...(camaraMonth ? [camaraMonth] : []),
    ]);
  const advisorySection = pol.cargo === "Diputado"
    ? apoyoDiputado?.diputado?.transparencia_camara?.asesorias_externas ?? null
    : camaraHistoricalTransparency?.sections.asesorias_externas ?? null;
  const advisoryAmountsByPeriod = pol.cargo === "Diputado" && advisorySection
    ? externalAdvisoryAmountsByPeriod(advisorySection.periods?.length ? advisorySection.periods : advisorySection.period ? [{ period: advisorySection.period, rows: advisorySection.rows }] : [])
    : new Map<string, number>();

  // ── Consolidar datos para el Panel Costo Mensual ──
  const staffAmountsByPeriod = new Map<string, number>();
  if (pol.cargo === "Senador") {
    for (const registro of apoyoSenador?.registros ?? []) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(registro.periodo)) continue;
      staffAmountsByPeriod.set(
        registro.periodo,
        (staffAmountsByPeriod.get(registro.periodo) ?? 0) + (registro.monto ?? 0),
      );
    }
  } else if (pol.cargo === "Diputado") {
    const monthlySupport = apoyoDiputado?.diputado?.personal_apoyo_por_periodo ?? {};
    for (const [period, snapshot] of Object.entries(monthlySupport)) {
      if (snapshot.status === "unpublished") continue;
      staffAmountsByPeriod.set(period, snapshot.rows.reduce((sum, row) => sum + (row.sueldo ?? 0), 0));
    }
    if (camaraMonth && !staffAmountsByPeriod.has(camaraMonth) && (apoyoDiputado?.n_personas ?? 0) > 0) {
      staffAmountsByPeriod.set(camaraMonth, apoyoDiputado?.total_mensual ?? 0);
    }
  }

  const mesesCosto = buildParliamentCostPeriods({
    expenseMonths: mesesGastos,
    staffAmountsByPeriod,
    advisoryAmountsByPeriod,
    salaryPeriod: remuneracion?.mes ?? null,
    salaryAmount: remuneracion?.bruto_mensual ?? null,
  }).map((month) => ({ ...month, etiqueta: formatPublishedMonth(month.periodo) }));
  const periodoCostoInicial = selectDefaultParliamentCostPeriod(mesesCosto);

  const headerData: PoliticoHeaderData = {
    id: pol.id,
    nombre_completo: pol.nombre_completo,
    cargo: pol.cargo,
    distrito_region: pol.distrito_region,
    numero_distrito: pol.numero_distrito,
    foto_url: pol.foto_url,
    twitter_handle: pol.twitter_handle,
    partido: partido ? {
      sigla: partido.sigla,
      nombre: partido.nombre,
      color_hex: partido.color_hex,
      logo_url: partido.logo_url,
    } : null,
    profesion: pol.profesion,
    estudios: pol.estudios,
    fecha_nacimiento: pol.fecha_nacimiento,
    lugar_nacimiento: pol.lugar_nacimiento,
    edad: pol.fecha_nacimiento ? edadEnAnos(pol.fecha_nacimiento) : null,
    currentPeriod,
    fichaCamara: pol.cargo === "Diputado" ? apoyoDiputado?.diputado?.ficha ?? null : null,
    dipInfo: getDipParaPolitico(pol.id, pol.nombre_completo),
    pctAsistencia: null,
    pctEmitioVoto,
    nominalIndicatorsInReview,
    attendanceInReview: true,
    nominalRecordsExcluded: verifiedVoteSummary.excludedRecords,
    presenteSinVotar: verifiedVoteSummary.noVote,
    sesionesPresentes: verifiedVoteSummary.present,
    totalSesiones,
    costoData: {
      meses: mesesCosto,
      periodoInicial: periodoCostoInicial,
      sueldoPublicado: remuneracion?.bruto_mensual ?? null,
      periodoSueldoPublicado: remuneracion?.mes ?? null,
      fuenteSueldoUrl: FUENTE_REMUNERACIONES.url,
    },
  };

  const sections = authoritySections();
  const content: Record<string, ReactNode> = {
    resumen: (<>
      <AuthorityProfileSummary months={mesesCosto} salary={{amount:remuneracion?.bruto_mensual ?? null,period:remuneracion?.mes ?? null}} expenses={latestProfileAmount(mesesCosto,"gastos")} staff={latestProfileAmount(mesesCosto,"personal")} salarySource={FUENTE_REMUNERACIONES.url} expensesSource={gastos[0]?.url ?? (pol.cargo === "Senador" ? "https://www.senado.cl/transparencia/gastos-operacionales-senadores" : "https://www.camara.cl/transparencia/gastosoperacionales.aspx")} staffSource={pol.cargo === "Diputado" ? `https://www.camara.cl/diputados/detalle/personaldepoyo.aspx?prmId=${diputadoIdParaPolitico(pol) ?? ""}` : apoyoSenador?.asignacion?.source_url ?? "https://www.senado.cl/transparencia/personal-de-apoyo-senadores"} />
      {remuneracion && (
        <div className="card-flat authority-remuneration-card" id="dieta-parlamentaria">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.5rem" }}>
            <div className="section-title" style={{ margin: 0, fontSize: "0.9rem" }}>
              Dieta parlamentaria
            </div>
            <SourceLink href={FUENTE_REMUNERACIONES.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: "0.72rem", color: "var(--text-subtle)", textDecoration: "none" }}>
              Fuente: Comisión art. 38 bis ↗
            </SourceLink>
          </div>
          <p style={{ fontSize: "0.82rem", color: "var(--text-primary)", margin: "0.5rem 0 0" }}>
            <strong style={{ fontFamily: "monospace" }}>
              {remuneracion.bruto_mensual.toLocaleString("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 })}
            </strong>
            {" · "}{remuneracion.mes ? formatPublishedMonth(remuneracion.mes) : "período no informado"}
            <span style={{ display: "block", fontSize: "0.7rem", color: "var(--text-subtle)", marginTop: "0.3rem" }}>
              Dieta bruta publicada para el mes indicado. No incluye personal, asesorías ni gastos operacionales; no se suman períodos.
            </span>
          </p>
        </div>
      )}
      {(pol.votos_2025 || candidatoServel) && (
        <div className="card-flat authority-electoral-card" id="seccion-electoral">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.5rem" }}>
            <div className="section-title" style={{ margin: 0, fontSize: "0.9rem" }}>
              Resultado electoral 2025
            </div>
            <SourceLink href="https://www.servel.cl" target="_blank" rel="noopener noreferrer" style={{ fontSize: "0.72rem", color: "var(--text-subtle)", textDecoration: "none" }}>
              Fuente: SERVEL ↗
            </SourceLink>
          </div>
          <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "0.3rem 0.9rem", fontSize: "0.78rem", margin: "0.5rem 0 0" }}>
            <dt style={{ color: "var(--text-muted)" }}>Votos obtenidos</dt>
            <dd style={{ margin: 0, fontFamily: "monospace" }}>
              {(candidatoServel?.votes_total ?? pol.votos_2025 ?? 0).toLocaleString("es-CL")}
            </dd>
            <dt style={{ color: "var(--text-muted)" }}>Porcentaje</dt>
            <dd style={{ margin: 0 }}>
              {pol.porcentaje_votos ? `${pol.porcentaje_votos.toLocaleString("es-CL", { minimumFractionDigits: 2 })}% de votos válidos` : "—"}
            </dd>
            <dt style={{ color: "var(--text-muted)" }}>Partido / pacto</dt>
            <dd style={{ margin: 0 }}>
              {candidatoServel?.party ?? pol.partido_electoral ?? "—"}
              {candidatoServel?.pact ? ` · ${candidatoServel.pact}` : pol.coalicion ? ` · ${pol.coalicion}` : ""}
            </dd>
            <dt style={{ color: "var(--text-muted)" }}>Elección</dt>
            <dd style={{ margin: 0 }}>16/11/2025</dd>
          </dl>
        </div>
      )}
      <div className="card-flat authority-affiliation-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.5rem" }}>
          <div className="section-title" style={{ margin: 0, fontSize: "0.9rem" }}>
            Afiliación política registrada
          </div>
          <span style={{ fontSize: "0.72rem", color: "var(--text-subtle)" }}>
            Fuente: nómina parlamentaria oficial
          </span>
        </div>
        {pol.militancias && pol.militancias.length > 0 ? (
          <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            {pol.militancias.map((m, index) => (
              <li key={index} style={{ fontSize: "0.85rem", color: "var(--text-primary)", lineHeight: 1.5 }}>
                {m.partido_nombre}
                {(m.desde || m.hasta) && (
                  <span style={{ color: "var(--text-subtle)" }}>
                    {" "}· {m.desde ?? "—"} → {m.hasta ?? "—"}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p style={{ fontSize: "0.85rem", color: "var(--text-primary)", lineHeight: 1.5, margin: "0.5rem 0 0" }}>
            {partido?.nombre ?? pol.partido_id}
            {currentPeriod ? ` · Período constitucional ${currentPeriod}` : ""}
          </p>
        )}
      </div>
    </>),
    gastos: (<div className="card-flat authority-expenses-card" id="seccion-gastos">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.4rem" }}>
                <div className="section-title" style={{ margin: 0, fontSize: "0.9rem" }}>
                  Gastos Operacionales Rendidos
                </div>
                <SourceLink
                  href={gastos[0]?.url ?? (pol.cargo?.toLowerCase().includes("senador") ? "https://www.senado.cl/transparencia/gastos-operacionales-senadores" : "https://www.camara.cl/transparencia/gastosoperacionales.aspx")}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: "0.72rem", color: "var(--text-subtle)", textDecoration: "none" }}
                >
                  Fuente: {pol.cargo?.toLowerCase().includes("senador") ? "Senado" : "Cámara"} ↗
                </SourceLink>
              </div>
              {gastos.length > 0 ? (
                <div style={{ marginTop: "0.5rem", display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  <div
                    style={{
                      textAlign: "center",
                      background: "var(--bg-surface-2)",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: 10,
                      padding: "0.75rem",
                    }}
                  >
                    <div style={{ fontFamily: "monospace", fontSize: "clamp(14px, 4.5vw, 1.25rem)", fontWeight: 800, color: "var(--text-primary)", wordBreak: "normal", overflowWrap: "normal", whiteSpace: "nowrap" }}>
                      {mesesGastos.length > 0 ? formatCLP(gastosTotales) : "Monto no informado"}
                    </div>
                    <div style={{ fontSize: "0.65rem", color: "var(--text-subtle)", marginTop: "0.2rem" }}>
                      Suma de montos informados · {periodosGastos.length} {periodosGastos.length === 1 ? "mes" : "meses"} con montos calculables
                    </div>
                  </div>

                  {periodosGastos.length > 1 && <GastosMensuales meses={mesesGastos} ultimo={ultimoPeriodoGastos} />}

                  {mesesGastos.length === 1 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                      {mesesGastos[0].items
                        .filter((item: { item: string; monto: number }) => item.monto > 0)
                        .map((item: { item: string; monto: number }) => (
                          <div
                            key={item.item}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              fontSize: "0.78rem",
                              gap: "0.5rem",
                            }}
                          >
                            <span style={{ color: "var(--text-primary)" }}>{item.item}</span>
                            <span style={{ fontFamily: "monospace", fontWeight: 600, color: "var(--text-primary)" }}>
                              {formatCLP(item.monto)}
                            </span>
                          </div>
                        ))}
                    </div>
                  )}

                  <p style={{ fontSize: "0.68rem", color: "var(--text-subtle)", margin: "0.2rem 0 0", lineHeight: 1.4 }}>
                    Gastos operacionales de la función parlamentaria (sede, traslación, telefonía, difusión, etc.) rendidos ante el Consejo Resolutivo de Asignaciones Parlamentarias.
                  </p>
                </div>
              ) : (
                <div style={{ marginTop: "0.5rem" }}>
                  <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", lineHeight: 1.5, margin: "0 0 0.5rem 0" }}>
                    Sin registros de gastos operacionales rendidos en el período para esta autoridad.
                  </p>
                  <SourceLink
                    href={pol.cargo?.toLowerCase().includes("senador") ? "https://www.senado.cl/transparencia/gastos-operacionales-senadores" : "https://www.camara.cl/transparencia/gastosoperacionales.aspx"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-ghost"
                    style={{ fontSize: "0.72rem", color: "var(--accent)", textDecoration: "none" }}
                  >
                    Ver portal oficial de gastos ↗
                  </SourceLink>
                </div>
              )}
            </div>),
    personal: (<div className="card-flat authority-staff-card" id="seccion-asesores">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.8rem" }}>
                <div className="section-title" style={{ margin: 0 }}>
                  Personal de Apoyo y Asesores
                </div>
                <span style={{ fontSize: "0.72rem", color: "var(--text-3)" }}>
                  Fuente: Transparencia Activa Congreso (CPLT) ↗
                </span>
              </div>
              <PersonalApoyoMensual
                cargo={pol.cargo as "Diputado" | "Senador"}
                mesesDisponibles={mesesDisponiblesPersonal}
                ultimoPeriodo={ultimoPeriodoPersonal}
                diputadoPersonal={apoyoDiputado?.diputado ?? null}
                senadorPersonal={apoyoSenador ? {
                  registros: apoyoSenador.registros,
                  ultimo_mes: apoyoSenador.ultimo_mes,
                  asignacion: apoyoSenador.asignacion,
                  evaluaciones: apoyoSenador.evaluaciones,
                } : null}
                fuenteUrl={pol.cargo === "Diputado"
                  ? `https://www.camara.cl/diputados/detalle/personaldepoyo.aspx?prmId=${diputadoIdParaPolitico(pol) ?? ""}`
                  : apoyoSenador?.asignacion?.source_url ?? "https://www.senado.cl/transparencia/personal-de-apoyo-senadores"}
              />
            </div>),
    asesorias: (<div id="asesorias-externas"><AuthorityAsesorias nombreCompleto={pol.nombre_completo} registrosPublicados={asesoriasParaPolitico(pol.nombre_completo)} fuentesPublicadas={fuentesAsesorias} /></div>),
    votaciones: (<><PoliticoActivityMetrics data={headerData} includeCosts={false} /><div className="container-main politico-editorial-profile__context" style={{ paddingTop: "1rem" }}>
        <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.82rem" }}>
          Cohesión de bancada: En revisión. La afiliación del catálogo no acredita pertenencia histórica a la fecha de cada voto.
        </p>
      </div><div className="card-flat authority-votes-card" id="seccion-votaciones" style={{ marginTop: "1.5rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.4rem" }}>
            <div className="section-title" style={{ margin: 0 }}>
              Historial de Votaciones
            </div>
            <span style={{ fontSize: "0.72rem", color: "var(--text-subtle)" }}>
              Fuente: {pol.cargo === "Diputado" ? "opendata.camara.cl" : "senado.cl"} ↗
            </span>
          </div>
          <VotacionesHistorial votaciones={votacionesFila} cargo={pol.cargo} />
        </div></>),
    probidad: (<div id="seccion-probidad"><AuthorityProbidad nombreCompleto={pol.nombre_completo} declaraciones={declaracionesParaPolitico(pol.nombre_completo)} /></div>),
    viajes: (<div id="seccion-viajes"><AuthorityViajes nombreCompleto={pol.nombre_completo} registrosPublicados={viajesParaPolitico(pol.nombre_completo)} fuentesPublicadas={fuentesViajes} /></div>),
    fuentes: (<AuthorityProfileSources chamber={pol.cargo} />),
  };
  return (
    <div className="politico-editorial-profile" style={{ minHeight: "100vh" }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <PoliticoScoreHeader data={headerData} compact />
      <AuthorityProfile sections={sections} content={content} />
      <div className="container-main"><SupportProjectBanner /></div>
    </div>
  );
}
