import {
  collection,
  documentId,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  setDoc,
} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';
import { db, RADICADOS_COLLECTION } from '../config/firebase-config.js';
import { esAdministrador } from '../modules/auth/roles.js';
import { obtenerUrlHttpsSegura } from '../utils/helpers.js';

export const COLECCION_CONSULTA_PUBLICA = 'consultaPublicaRadicados';
const REFERENCIA_MIGRACION = doc(db, 'consultaPublicaMigraciones', 'ciudadanos-v1');
const TAMANO_PAGINA_MIGRACION_PUBLICA = 250;

function crearVistaPublica(radicado, registro) {
  const otrosEstados = String(registro.otrosEstados || '').trim();
  const estadoGestion = ['Para conocimiento', 'No requiere respuesta'].find(
    estado => estado.toLocaleLowerCase('es-CO') === otrosEstados.toLocaleLowerCase('es-CO')
  ) || '';
  const prorroga = registro.prorroga && typeof registro.prorroga === 'object'
    ? {
        fechaAnterior: String(registro.prorroga.fechaAnterior || ''),
        nuevaFecha: String(registro.prorroga.nuevaFecha || ''),
        diasHabilesAdicionales: Number(registro.prorroga.diasHabilesAdicionales) || 0,
        archivoUrl: obtenerUrlHttpsSegura(registro.prorroga.archivoUrl),
        registradoEn: String(registro.prorroga.registradoEn || '')
      }
    : null;
  const respuestaUrl = obtenerUrlHttpsSegura(registro.respuestaUrl);
  const respuestaArchivos = Array.isArray(registro.respuestaArchivos)
    ? registro.respuestaArchivos
      .map(url => obtenerUrlHttpsSegura(url))
      .filter(Boolean)
      .slice(0, 10)
    : [];
  if (!respuestaArchivos.length && respuestaUrl) respuestaArchivos.push(respuestaUrl);

  return {
    radicado,
    dependencia: String(registro.dependencia || ''),
    estado: String(registro.estado || 'VIGENTE'),
    fechaRadicacion: String(registro.fechaRadicacion || ''),
    fechaHoraRadicacion: String(registro.fechaHoraRadicacion || ''),
    fechaRecepcion: String(registro.fechaRecepcion || ''),
    fechaAsignacion: String(registro.fechaAsignacion || ''),
    fechaCambioEstado: String(registro.fechaCambioEstado || ''),
    fechaVencimiento: String(registro.fechaVencimiento || registro.fechaEntrega || ''),
    fechaRemisionCompetencia: String(registro.fechaRemisionCompetencia || ''),
    fechaRecepcionCompetencia: String(registro.fechaRecepcionCompetencia || ''),
    remisionOrigenDependencia: String(registro.remisionOrigenDependencia || ''),
    dependenciasDestino: Array.isArray(registro.dependenciasDestino)
      ? registro.dependenciasDestino.filter(dependencia => typeof dependencia === 'string')
      : [],
    enTramite: Boolean(String(registro.funcionarioAsignado || '').trim()),
    respuestaUrl,
    respuestaArchivos,
    respuestaSoloEvidencia: registro.respuestaSoloEvidencia === true,
    fechaCargaRespuesta: String(registro.fechaCargaRespuesta || ''),
    otrosEstados: estadoGestion,
    observaciones: String(registro.observaciones || '').trim(),
    notificacionRespuestaTipo: String(registro.notificacionRespuestaTipo || '').trim(),
    notificacionRespuestaContacto: String(registro.notificacionRespuestaContacto || '').trim(),
    prorroga
  };
}

export async function sincronizarConsultaPublicaRadicado(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new Error('Se requiere el identificador del radicado para publicar su consulta.');
  }
  const referencia = doc(db, RADICADOS_COLLECTION, id);
  const snapshot = await getDoc(referencia);
  if (!snapshot.exists()) {
    throw new Error(`No se encontró el radicado ${id} para actualizar su consulta pública.`);
  }
  const registro = snapshot.data();
  if (registro.radicado !== id) return false;

  await setDoc(
    doc(db, COLECCION_CONSULTA_PUBLICA, id),
    crearVistaPublica(id, registro)
  );
  return true;
}

export async function eliminarConsultaPublicaRadicado(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new Error('Se requiere el identificador del radicado para eliminar su consulta pública.');
  }
  await deleteDoc(doc(db, COLECCION_CONSULTA_PUBLICA, id));
}

export async function publicarConsultasPublicasCiudadanasFaltantes() {
  if (!esAdministrador()) {
    throw new Error('Solo el administrador puede preparar las consultas públicas existentes.');
  }
  const migracion = await getDoc(REFERENCIA_MIGRACION);
  if (migracion.exists() && migracion.data().version === 2) return 0;

  const ultimoDocumento = migracion.exists()
    ? String(migracion.data().ultimoDocumento || '')
    : '';
  const condiciones = [orderBy(documentId())];
  if (ultimoDocumento) condiciones.push(startAfter(ultimoDocumento));
  condiciones.push(limit(TAMANO_PAGINA_MIGRACION_PUBLICA));
  const radicados = await getDocs(query(
    collection(db, RADICADOS_COLLECTION),
    ...condiciones
  ));
  const faltantes = radicados.docs.filter(documento => (
    typeof documento.data().radicado === 'string'
    && documento.data().radicado === documento.id
  ));

  for (let inicio = 0; inicio < faltantes.length; inicio += 10) {
    const grupo = faltantes.slice(inicio, inicio + 10);
    await Promise.all(grupo.map(documento => setDoc(
      doc(db, COLECCION_CONSULTA_PUBLICA, documento.id),
      crearVistaPublica(documento.id, documento.data())
    )));
  }
  if (radicados.size < TAMANO_PAGINA_MIGRACION_PUBLICA) {
    await setDoc(REFERENCIA_MIGRACION, {
      version: 2,
      completadaEn: new Date().toISOString()
    });
  } else {
    await setDoc(REFERENCIA_MIGRACION, {
      version: 1,
      ultimoDocumento: radicados.docs[radicados.docs.length - 1].id
    });
  }
  return faltantes.length;
}
