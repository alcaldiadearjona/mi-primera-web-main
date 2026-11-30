import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

const scriptPath = fileURLToPath(new URL('../apps-script/Code.gs', import.meta.url));
const script = readFileSync(scriptPath, 'utf8');
const fileId = '123456789012345678901234567890';
const fileUrl = `https://drive.google.com/file/d/${fileId}/view`;
const radicado = 'R-2026-04482';
const uploadId = 'carga-virtual-8b733ead';

function ejecutarRenombrePdf({
  propietario = 'ciudadano-1',
  descripcion = `PQRS_RADICADO_UPLOAD:${uploadId}`,
  origen = 'ciudadano',
  perfil = { rol: 'administrador' },
  idRegistro = radicado
} = {}) {
  let nombreArchivo = `Radicado_${uploadId}_Ciudadano_solicitud.pdf`;
  const contexto = {
    DriveApp: {
      getFileById(id) {
        assert.equal(id, fileId);
        return {
          getDescription() {
            return descripcion;
          },
          getName() {
            return nombreArchivo;
          },
          setName(nombre) {
            nombreArchivo = nombre;
          }
        };
      }
    },
    UrlFetchApp: {
      fetch(url, opciones) {
        assert.equal(opciones.headers.Authorization, 'Bearer token-test');
        if (url.endsWith(`/documents/usuarios/ciudadano-1`)) {
          return {
            getResponseCode() {
              return 200;
            },
            getContentText() {
              return JSON.stringify({
                fields: Object.fromEntries(
                  Object.entries(perfil).map(([clave, valor]) => [clave, { stringValue: valor }])
                )
              });
            }
          };
        }
        assert.match(url, new RegExp(`/documents/radicados/${idRegistro}$`));
        const campos = {
          radicado: { stringValue: radicado },
          origenSolicitud: { stringValue: origen },
          ...(origen === 'ciudadano'
            ? {
                ciudadanoUid: { stringValue: propietario },
                pdfCiudadanoUrl: { stringValue: fileUrl },
                pdfCiudadanoNombre: { stringValue: 'solicitud.pdf' }
              }
            : {
                pdfUrl: { stringValue: fileUrl },
                pdfNombre: { stringValue: 'solicitud.pdf' }
              })
        };
        return {
          getResponseCode() {
            return 200;
          },
          getContentText() {
            return JSON.stringify({ fields: campos });
          }
        };
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(texto) {
        return {
          texto,
          setMimeType() {
            return this;
          }
        };
      }
    }
  };
  vm.runInNewContext(script, contexto);
  const salida = contexto.doPost({
    postData: {
      contents: JSON.stringify({
        action: 'renameRadicadoPdf',
        uid: 'ciudadano-1',
        idToken: 'token-test',
        radicado,
        idRegistro,
        uploadId
      })
    }
  });
  return { resultado: JSON.parse(salida.texto), nombreArchivo };
}

test('renames a citizen PDF only when its radicado belongs to the requesting user', () => {
  const { resultado, nombreArchivo } = ejecutarRenombrePdf();

  assert.equal(resultado.status, 'success');
  assert.equal(resultado.uploadId, uploadId);
  assert.equal(nombreArchivo, `Radicado_${radicado}_solicitud.pdf`);
});

test('does not rename a PDF when the radicado belongs to another user', () => {
  const { resultado, nombreArchivo } = ejecutarRenombrePdf({ propietario: 'otro-ciudadano' });

  assert.equal(resultado.status, 'error');
  assert.match(resultado.message, /no pertenece a esta cuenta/);
  assert.equal(nombreArchivo, `Radicado_${uploadId}_Ciudadano_solicitud.pdf`);
});

test('does not rename a file that was not created by this upload', () => {
  const { resultado, nombreArchivo } = ejecutarRenombrePdf({ descripcion: 'archivo-ajeno' });

  assert.equal(resultado.status, 'error');
  assert.match(resultado.message, /no corresponde a la carga/);
  assert.equal(nombreArchivo, `Radicado_${uploadId}_Ciudadano_solicitud.pdf`);
});

test('renames a reception PDF using its separate Firestore document ID for an admin', () => {
  const { resultado, nombreArchivo } = ejecutarRenombrePdf({
    origen: 'recepcion',
    idRegistro: 'auto-id-de-documento',
    perfil: { rol: 'administrador' }
  });

  assert.equal(resultado.status, 'success');
  assert.equal(nombreArchivo, `Radicado_${radicado}_solicitud.pdf`);
});

test('does not rename a reception PDF for a non-admin user', () => {
  const { resultado, nombreArchivo } = ejecutarRenombrePdf({
    origen: 'recepcion',
    idRegistro: 'auto-id-de-documento',
    perfil: { rol: 'funcionario', dependencia: 'Secretaría de Salud' }
  });

  assert.equal(resultado.status, 'error');
  assert.match(resultado.message, /Solo el Administrador/);
  assert.equal(nombreArchivo, `Radicado_${uploadId}_Ciudadano_solicitud.pdf`);
});
