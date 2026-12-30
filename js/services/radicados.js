import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where
} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';
import { db, RADICADOS_COLLECTION } from '../config/firebase-config.js';
import { datosRadicados, dependenciaActual, establecerDatosRadicados } from '../data/radicados.js';
import {
  esAdministrador,
  esFuncionario,
  obtenerDependenciaSesion,
  obtenerFuncionarioAsignadoSesion
} from '../modules/auth/roles.js';
import { sumarDiasHabilesColombia } from '../utils/helpers.js';
import { actualizarContadores, actualizarResumenRadicados } from '../modules/radicados/resumen.js';
import { abrirDependencia } from '../modules/radicados/detalle.js';
import {
  establecerErrorDependenciasInforme,
  establecerDependenciasInforme
} from '../modules/informes/tablero.js';

const periodosRadicadosCargados = new Map();
const cargasPeriodoRadicados = new Map();
let cargaAnoInicialRadicados;
let cargaPeriodoMasRecienteRadicados;

function crearCondicionesAccesoRadicados() {
  if (!esAdministrador() && !esFuncionario()) {
    throw new Error('Se requiere una sesión autorizada para consultar los radicados.');
  }

  const condiciones = [];
  if (!esAdministrador() && esFuncionario()) {
    condiciones.push(where('dependencia', '==', obtenerDependenciaSesion()));
    if (obtenerFuncionarioAsignadoSesion()) {
      condiciones.push(where('funcionarioAsignado', '==', obtenerFuncionarioAsignadoSesion()));
    }
  }
  return condiciones;
}

export async function obtenerAnoInicialRadicados() {
  if (!cargaAnoInicialRadicados) {
    cargaAnoInicialRadicados = (async () => {
      const snapshot = await getDocs(query(
        collection(db, RADICADOS_COLLECTION),
        ...crearCondicionesAccesoRadicados(),
        orderBy('fechaRadicacion', 'asc'),
        limit(1)
      ));
      if (snapshot.empty) return String(new Date().getFullYear());

      const fecha = String(snapshot.docs[0].data().fechaRadicacion || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        throw new Error('No fue posible determinar el año inicial de los radicados.');
      }
      return fecha.slice(0, 4);
    })();
  }

  try {
    return await cargaAnoInicialRadicados;
  } catch (error) {
    cargaAnoInicialRadicados = null;
    throw error;
  }
}

export async function obtenerPeriodoMasRecienteRadicados() {
  if (!cargaPeriodoMasRecienteRadicados) {
    cargaPeriodoMasRecienteRadicados = (async () => {
      const snapshot = await getDocs(query(
        collection(db, RADICADOS_COLLECTION),
        ...crearCondicionesAccesoRadicados(),
        orderBy('fechaRadicacion', 'desc'),
        limit(1)
      ));
      if (snapshot.empty) {
        const periodoActual = new Intl.DateTimeFormat('sv-SE', {
          timeZone: 'America/Bogota',
          year: 'numeric',
          month: '2-digit'
        }).format(new Date());
        return { ano: periodoActual.slice(0, 4), mes: periodoActual.slice(5, 7) };
      }

      const fecha = String(snapshot.docs[0].data().fechaRadicacion || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        throw new Error('No fue posible determinar el periodo más reciente de los radicados.');
      }
      return { ano: fecha.slice(0, 4), mes: fecha.slice(5, 7) };
    })();
  }

  try {
    return await cargaPeriodoMasRecienteRadicados;
  } catch (error) {
    cargaPeriodoMasRecienteRadicados = null;
    throw error;
  }
}

function obtenerRangoConsulta({ ano, mes, inicio, fin } = {}) {
  if (inicio || fin) {
    return {
      inicio: inicio || '0000-01-01',
      fin: fin || '9999-12-31',
      clave: `rango:${inicio || ''}:${fin || ''}`
    };
  }

  const ahora = new Date();
  const anoActual = String(ahora.getFullYear());
  const mesActual = String(ahora.getMonth() + 1).padStart(2, '0');
  const anoConsulta = ano ?? (dependenciaActual
    ? document.getElementById('filtroAno')?.value ?? anoActual
    : anoActual);
  const mesConsulta = mes ?? (dependenciaActual
    ? document.getElementById('filtroMes')?.value ?? mesActual
    : mesActual);
  if (!anoConsulta) {
    return {
      inicio: '0000-01-01',
      fin: '9999-12-31',
      clave: 'todos'
    };
  }
  const mesKey = `${anoConsulta}-${mesConsulta}`;
  if (mesConsulta && anoConsulta) {
    const ultimoDia = new Date(Number(anoConsulta), Number(mesConsulta), 0).getDate();
    return {
      inicio: `${mesKey}-01`,
      fin: `${mesKey}-${String(ultimoDia).padStart(2, '0')}`,
      clave: mesKey
    };
  }

  if (!mesConsulta && anoConsulta) return {
    inicio: `${anoConsulta}-01-01`,
    fin: `${anoConsulta}-12-31`,
    clave: `ano:${anoConsulta}`
  };
  return {
    inicio: `${anoConsulta}-01-01`,
    fin: `${anoConsulta}-12-31`,
    clave: `ano:${anoConsulta}`
  };
}

function perteneceAlRango(registro, { inicio, fin }) {
  const fecha = String(registro.fechaRadicacion || '').slice(0, 10);
  return fecha >= inicio && fecha <= fin;
}

function periodoRadicadoCargado(rango) {
  return Array.from(periodosRadicadosCargados.values()).some(periodo => (
    periodo.inicio <= rango.inicio && periodo.fin >= rango.fin
  ));
}

function mapearRadicado(documento) {
  const item = documento.data();
  const dependencia = item.dependencia;
  return {
    id: documento.id,
    dependencia,
    radicado: item.radicado,
    estado: item.estado || 'VIGENTE',
    tipoCanal: item.tipoCanal || '',
    fechaRadicacion: item.fechaRadicacion || '',
    fechaHoraRadicacion: item.fechaHoraRadicacion || '',
    fechaRecepcion: item.fechaRecepcion || '',
    horaRadicacion: item.horaRadicacion || '',
    fechaEntregaManual: item.fechaEntregaManual || '',
    fechaVencimiento: item.fechaVencimiento || item.fechaEntrega || sumarDiasHabilesColombia(item.fechaRadicacion, item.diasHabiles || 15),
    diasHabiles: item.diasHabiles === '' ? '' : item.diasHabiles ?? 15,
    folios: item.folios ?? '',
    anexos: item.anexos ?? '',
    dependenciaResponsable: item.dependenciaResponsable || '',
    remitente: item.remitente,
    asunto: item.asunto,
    funcionarioAsignado: item.funcionarioAsignado || '',
    fechaAsignacion: item.fechaAsignacion || '',
    fechaCambioEstado: item.fechaCambioEstado || '',
    pdfUrl: item.pdfUrl || '',
    pdfNombre: item.pdfNombre || '',
    pdfAdjuntosCorreo: Array.isArray(item.pdfAdjuntosCorreo)
      ? item.pdfAdjuntosCorreo
        .filter(adjunto => adjunto && typeof adjunto.url === 'string')
        .map(adjunto => ({
          nombre: String(adjunto.nombre || 'Adjunto PDF'),
          url: adjunto.url
        }))
      : [],
    pdfCiudadanoUrl: item.pdfCiudadanoUrl || '',
    pdfCiudadanoNombre: item.pdfCiudadanoNombre || '',
    aceptaTratamientoDatos: item.aceptaTratamientoDatos === true,
    respuestaUrl: item.respuestaUrl || '',
    respuestaArchivos: Array.isArray(item.respuestaArchivos)
      ? item.respuestaArchivos.filter(url => typeof url === 'string').slice(0, 10)
      : [],
    respuestaSoloEvidencia: item.respuestaSoloEvidencia === true,
    respuestaEnviarAlCiudadano: item.respuestaEnviarAlCiudadano === true,
    fechaCargaRespuesta: item.fechaCargaRespuesta || '',
    correoRespuestaEstado: item.correoRespuestaEstado || '',
    correoRespuestaFecha: item.correoRespuestaFecha || '',
    correoRespuestaError: item.correoRespuestaError || '',
    tipoPeticion: item.tipoPeticion || '',
    otrosEstados: item.otrosEstados || '',
    observaciones: item.observaciones || '',
    observacionesDestinatario: item.observacionesDestinatario || '',
    notificacionRespuestaTipo: item.notificacionRespuestaTipo || '',
    notificacionRespuestaContacto: item.notificacionRespuestaContacto || '',
    dependenciasRecibidas: Array.isArray(item.dependenciasRecibidas) ? item.dependenciasRecibidas : [],
    dependenciasRechazadas: Array.isArray(item.dependenciasRechazadas) ? item.dependenciasRechazadas : [],
    rechazosCompetencia: Array.isArray(item.rechazosCompetencia) ? item.rechazosCompetencia : [],
    dependenciasDestino: Array.isArray(item.dependenciasDestino) ? item.dependenciasDestino : [],
    dependenciasVinculadas: Array.isArray(item.dependenciasVinculadas) ? item.dependenciasVinculadas : [],
    vinculadaPorCompetencia: item.vinculadaPorCompetencia === true,
    dependenciasAgregadasManualmente: Array.isArray(item.dependenciasAgregadasManualmente)
      ? item.dependenciasAgregadasManualmente
      : [],
    remisionOrigenId: item.remisionOrigenId || '',
    remisionOrigenColeccion: item.remisionOrigenColeccion || RADICADOS_COLLECTION,
    remisionOrigenDependencia: item.remisionOrigenDependencia || '',
    remisionOrigenRadicado: item.remisionOrigenRadicado || '',
    fechaRemisionCompetencia: item.fechaRemisionCompetencia || '',
    fechaRecepcionCompetencia: item.fechaRecepcionCompetencia || '',
    prorroga: item.prorroga && typeof item.prorroga === 'object'
      ? {
          fechaAnterior: item.prorroga.fechaAnterior || '',
          nuevaFecha: item.prorroga.nuevaFecha || '',
          diasHabilesAdicionales: Number(item.prorroga.diasHabilesAdicionales) || 0,
          archivoNombre: item.prorroga.archivoNombre || '',
          archivoUrl: item.prorroga.archivoUrl || '',
          registradoEn: item.prorroga.registradoEn || ''
        }
      : null
  };
}

export async function cargarDatosDesdeFirebase(opciones = {}) {
  const filtrosDetalle = dependenciaActual
    ? {
        busqueda: document.getElementById('inputBuscar')?.value || '',
        ano: document.getElementById('filtroAno')?.value || '',
        mes: document.getElementById('filtroMes')?.value || '',
        mesesDesplegados: Array.from(
          document.querySelectorAll('#cuerpoTablaExclusiva .month-group-toggle[aria-expanded="true"]')
        )
          .map(button => button.closest('tr')?.nextElementSibling?.dataset.monthGroup)
          .filter(Boolean)
      }
    : null;

  try {
    const rango = obtenerRangoConsulta(opciones);
    const forzar = opciones.forzar ?? true;
    if (periodoRadicadoCargado(rango) && !forzar) {
      establecerDependenciasInforme();
      return true;
    }
    if (cargasPeriodoRadicados.has(rango.clave)) {
      return await cargasPeriodoRadicados.get(rango.clave);
    }

    const registrosRef = collection(db, RADICADOS_COLLECTION);
    const condiciones = crearCondicionesAccesoRadicados();
    condiciones.push(where('fechaRadicacion', '>=', rango.inicio));
    condiciones.push(where('fechaRadicacion', '<=', rango.fin));
    const promesaConsulta = (async () => {
      const querySnapshot = await getDocs(query(registrosRef, ...condiciones));
      console.log(`Consulta Firestore a "${RADICADOS_COLLECTION}" (${rango.clave}): ${querySnapshot.size} documentos encontrados.`);
      const registrosNuevos = querySnapshot.docs
        .map(mapearRadicado)
        .filter(registro => (
          registro.estado !== 'PENDIENTE_GESTION'
          && datosRadicados[registro.dependencia]
        ));
      const identificadores = new Set(registrosNuevos.map(registro => registro.id));
      const datosActualizados = Object.fromEntries(
        Object.entries(datosRadicados).map(([dependencia, lista]) => [
          dependencia,
          lista.filter(registro => !perteneceAlRango(registro, rango) && !identificadores.has(registro.id))
        ])
      );
      registrosNuevos.forEach(registro => datosActualizados[registro.dependencia].push(registro));
      establecerDatosRadicados(datosActualizados);
      periodosRadicadosCargados.set(rango.clave, { inicio: rango.inicio, fin: rango.fin });

      actualizarContadores();
      actualizarResumenRadicados();
      establecerDependenciasInforme();
      if (dependenciaActual && opciones.actualizarVista !== false) {
        abrirDependencia(dependenciaActual);
        if (filtrosDetalle) {
          const inputBuscar = document.getElementById('inputBuscar');
          const filtroAno = document.getElementById('filtroAno');
          const filtroMes = document.getElementById('filtroMes');
          if (inputBuscar) inputBuscar.value = filtrosDetalle.busqueda;
          if (filtroAno) filtroAno.value = filtrosDetalle.ano;
          if (filtroMes) filtroMes.value = filtrosDetalle.mes;
          await window.aplicarFiltrosRadicados?.();

          document.querySelectorAll('#cuerpoTablaExclusiva .month-group-toggle').forEach(button => {
            if (button.getAttribute('aria-expanded') === 'true') {
              window.toggleMonthGroup?.(button);
            }
          });
          document.querySelectorAll('#cuerpoTablaExclusiva .month-group-toggle').forEach(button => {
            const mesKey = button.closest('tr')?.nextElementSibling?.dataset.monthGroup;
            if (mesKey && filtrosDetalle.mesesDesplegados.includes(mesKey)) {
              window.toggleMonthGroup?.(button);
            }
          });
        }
      }
      return true;
    })();
    cargasPeriodoRadicados.set(rango.clave, promesaConsulta);
    try {
      return await promesaConsulta;
    } finally {
      cargasPeriodoRadicados.delete(rango.clave);
    }
  } catch (err) {
    console.error('Error cargando desde Firebase:', err);
    establecerErrorDependenciasInforme();
    const resumenRecientes = document.getElementById('resumenRecientes');
    if (resumenRecientes) {
      resumenRecientes.textContent = 'No fue posible cargar los vencimientos.';
    }
    return false;
  }
}
