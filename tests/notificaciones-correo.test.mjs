import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

const modulePath = fileURLToPath(
  new URL('../js/modules/radicados/notificaciones-correo.js', import.meta.url)
);
const moduleSource = readFileSync(modulePath, 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace(/^export /gm, '');

function crearEntornoNotificacion(resultado) {
  const contexto = {
    auth: {
      currentUser: {
        uid: 'usuario-1',
        async getIdToken() {
          return 'token-valido';
        }
      }
    },
    GOOGLE_SCRIPT_URL: 'https://script.google.com/macros/s/test/exec',
    async fetch() {
      return {
        ok: true,
        async json() {
          return resultado;
        }
      };
    },
    async mostrarAviso() {}
  };
  vm.runInNewContext(
    `${moduleSource}\nthis.enviarNotificacionCorreo = enviarNotificacionCorreo;`,
    contexto
  );
  return contexto;
}

test('no atribuye un error 429 de Firestore a una versión anterior de Apps Script', async () => {
  const contexto = crearEntornoNotificacion({
    version: 'email-notifications-17',
    status: 'error',
    stage: 'validando el perfil en Firestore',
    message: 'Firestore rechazó la validación por límite de lecturas o solicitudes (HTTP 429).'
  });

  await assert.rejects(
    () => contexto.enviarNotificacionCorreo('remision'),
    error => {
      assert.match(error.message, /cuota de lecturas del proyecto/);
      assert.doesNotMatch(error.message, /versión anterior/);
      return true;
    }
  );
});

test('informa cuando la versión reportada por Apps Script no coincide', async () => {
  const contexto = crearEntornoNotificacion({
    version: 'email-notifications-16',
    status: 'error',
    stage: 'validando la solicitud',
    message: 'Error de prueba.'
  });

  await assert.rejects(
    () => contexto.enviarNotificacionCorreo('remision'),
    /la aplicación espera email-notifications-17, pero Apps Script reporta email-notifications-16/i
  );
});
