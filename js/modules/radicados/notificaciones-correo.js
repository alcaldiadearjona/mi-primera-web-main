import { auth, GOOGLE_SCRIPT_URL } from '../../config/firebase-config.js';
import { mostrarAviso } from '../ui/avisos.js';

const VERSION_APPS_SCRIPT_ESPERADA = 'email-notifications-17';

export async function enviarNotificacionCorreo(tipo, datos = {}) {
  const usuario = auth.currentUser;
  if (!usuario) throw new Error('Debes iniciar sesión para enviar una notificación por correo.');

  const token = await usuario.getIdToken();
  const respuesta = await fetch(GOOGLE_SCRIPT_URL, {
    method: 'POST',
    body: JSON.stringify({
      action: 'notification',
      tipo,
      ...datos,
      uid: usuario.uid,
      idToken: token
    })
  });
  if (!respuesta.ok) {
    throw new Error(`El servicio de correo respondió con el estado ${respuesta.status}.`);
  }

  const resultado = await respuesta.json();
  if (resultado.status !== 'success') {
    const versionReportada = String(resultado.version || '');
    const versionDifiere = Boolean(versionReportada)
      && versionReportada !== VERSION_APPS_SCRIPT_ESPERADA;
    const errorCuotaFirestore = resultado.stage === 'validando el perfil en Firestore'
      && /\b429\b/.test(String(resultado.message || ''));
    const diagnostico = resultado.stage ? ` (etapa: ${resultado.stage})` : '';
    const detalles = [];
    if (versionDifiere) {
      detalles.push(
        `La aplicación espera ${VERSION_APPS_SCRIPT_ESPERADA}, pero Apps Script reporta ${versionReportada}; verifica que ambas versiones estén publicadas y sean compatibles.`
      );
    }
    if (errorCuotaFirestore) {
      detalles.push(
        'Firestore rechazó la lectura con HTTP 429; revisa la cuota de lecturas del proyecto.'
      );
    }
    if (!resultado.version) {
      detalles.push(
        'Apps Script respondió sin información de versión; revisa sus ejecuciones para identificar el error.'
      );
    }
    const detalleError = detalles.length ? ` ${detalles.join(' ')}` : '';
    throw new Error(
      `${resultado.message || 'El servicio de correo no pudo procesar la notificación.'}${diagnostico}${detalleError}`
    );
  }
  return resultado;
}

export async function informarResultadoNotificacionCorreo(tipo, datos) {
  try {
    const resultado = await enviarNotificacionCorreo(tipo, datos);
    const destinosSinCorreo = Array.isArray(resultado.skipped)
      ? [...new Set(resultado.skipped)]
      : [];
    if (destinosSinCorreo.length) {
      await mostrarAviso(
        resultado.sent
          ? `Se enviaron ${resultado.sent} correo(s). Falta configurar el correo de: ${destinosSinCorreo.join(', ')}.`
          : `La acción se completó, pero falta configurar el correo de: ${destinosSinCorreo.join(', ')}.`,
        { tipo: 'warning', titulo: 'Acción completada; notificación parcial' }
      );
    } else if (resultado.sent === 0 && !resultado.alreadySent) {
      await mostrarAviso('La acción se completó, pero no se envió ningún correo.', {
        tipo: 'warning',
        titulo: 'Acción completada; correo no enviado'
      });
    }
  } catch (error) {
    console.error('No fue posible enviar la notificación por correo:', error);
    await mostrarAviso(
      `La acción se completó correctamente, pero no se pudo enviar el correo: ${error.message}`,
      { tipo: 'warning', titulo: 'Acción completada; correo no enviado' }
    );
  }
}
