import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

const scriptPath = fileURLToPath(new URL('../apps-script/Code.gs', import.meta.url));
const script = readFileSync(scriptPath, 'utf8');
const manifestPath = fileURLToPath(new URL('../apps-script/appsscript.json', import.meta.url));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

test('declara Drive API avanzada v2 para generar PDF de correos', () => {
  assert.ok(manifest.dependencies.enabledAdvancedServices.some(servicio => (
    servicio.userSymbol === 'Drive'
    && servicio.serviceId === 'drive'
    && servicio.version === 'v2'
  )));
});

function camposFirestore(valores) {
  return Object.fromEntries(Object.entries(valores).map(([clave, valor]) => {
    if (typeof valor === 'string') return [clave, { stringValue: valor }];
    if (typeof valor === 'boolean') return [clave, { booleanValue: valor }];
    if (typeof valor === 'number') return [clave, { integerValue: String(valor) }];
    return [clave, { nullValue: null }];
  }));
}

function datosFirestore(campos) {
  function decodificar(valor) {
    if (valor.stringValue !== undefined) return valor.stringValue;
    if (valor.integerValue !== undefined) return Number(valor.integerValue);
    if (valor.booleanValue !== undefined) return valor.booleanValue;
    if (valor.arrayValue) return (valor.arrayValue.values || []).map(decodificar);
    if (valor.mapValue) return datosFirestore(valor.mapValue.fields || {});
    return null;
  }
  return Object.fromEntries(Object.entries(campos).map(([clave, valor]) => [clave, decodificar(valor)]));
}

function crearEntorno({
  falloPrimerEnvio = false,
  autoSubmitted = '',
  adjuntos = [],
  cuerpoTexto = 'Solicito información sobre <mi trámite>.',
  cuerpoHtml = '<p>cuerpo html</p>',
  from = '"<img src=x>" <ciudadano@example.com>',
  asunto = 'Consulta <urgente>',
  falloPrimerReenvioA = '',
  fallosFirestore429 = 0,
  to = 'contactenos@arjona.gov.co',
  cc = '',
  bcc = ''
} = {}) {
  const correoBuzon = 'contactenos@arjona.gov.co';
  const fechaRevision = Date.now() - 60000;
  const fechaMensaje = new Date(Date.now() - 20000);
  const idMensaje = 'gmail-message-1';
  const radicados = new Map([
    ['radicadosEntradaSecuencias/2026', {
      fields: camposFirestore({ anio: 2026, ultimo: 4380, ultimoRadicado: 'R-2026-04380' }),
      updateTime: '2026-12-29T10:00:00.000Z'
    }]
  ]);
  const correosEnviados = [];
  const correosReenviados = [];
  let mensajeMarcadoLeido = false;
  const propiedades = new Map([
    ['CONTACTENOS_EMAIL', correoBuzon],
    ['CONTACTENOS_LAST_CHECK_MS', String(fechaRevision)]
  ]);
  const mensaje = {
    getDate: () => fechaMensaje,
    getFrom: () => from,
    getId: () => idMensaje,
    getTo: () => to,
    getCc: () => cc,
    getBcc: () => bcc,
    getHeader: nombre => nombre === 'Auto-Submitted' ? autoSubmitted : '',
    getPlainBody: () => cuerpoTexto,
    getBody: () => cuerpoHtml,
    getSubject: () => asunto,
    getAttachments: () => adjuntos,
    forward: destinatario => {
      if (destinatario === destinatarioConFalloPendiente) {
        destinatarioConFalloPendiente = '';
        throw new Error(`Fallo temporal de reenvío a ${destinatario}`);
      }
      correosReenviados.push(destinatario);
    },
    markRead: () => {
      mensajeMarcadoLeido = true;
    }
  };
  let falloPendiente = falloPrimerEnvio;
  let destinatarioConFalloPendiente = falloPrimerReenvioA;
  let siguienteTransaccion = 0;
  let fallosFirestore429Pendientes = fallosFirestore429;
  let siguienteArchivo = 0;
  let siguienteDocumentoTemporal = 0;
  const archivosDrive = new Map();
  const documentosTemporales = new Map();
  const insercionesDrive = [];
  const blobsExportados = [];
  const htmlImportados = [];
  const esperasFirestore = [];
  const contexto = {
    ContentService: {},
    GmailApp: {
      search() {
        return [{ getMessages: () => [mensaje] }];
      }
    },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'anyone' },
      Permission: { VIEW: 'view' },
      getFolderById(id) {
        assert.equal(id, '1yRe1EEuSPXrv-ssv_qmpuY6oKmSxsRDw');
        return {
          getFilesByName(nombre) {
            const archivos = [...archivosDrive.values()].filter(archivo => archivo.nombre === nombre);
            let indice = 0;
            return {
              hasNext: () => indice < archivos.length,
              next: () => archivos[indice++]
            };
          },
          createFile(blob) {
            siguienteArchivo += 1;
            const archivo = {
              nombre: blob.nombre,
              url: `https://drive.google.com/file/d/${siguienteArchivo}/view`,
              getName() {
                return this.nombre;
              },
              getMimeType: () => 'application/pdf',
              setDescription(descripcion) {
                this.descripcion = descripcion;
              },
              setSharing() {},
              getUrl() {
                return this.url;
              }
            };
            archivosDrive.set(archivo.nombre, archivo);
            return archivo;
          }
        };
      },
      getFileById(id) {
        return {
          setTrashed(trashed) {
            if (trashed) documentosTemporales.delete(id);
          }
        };
      }
    },
    Drive: {
      Files: {
        insert(metadata, blob, opciones) {
          insercionesDrive.push({ metadata, opciones });
          siguienteDocumentoTemporal += 1;
          const id = `temporal-${siguienteDocumentoTemporal}`;
          documentosTemporales.set(id, { metadata, blob });
          htmlImportados.push(blob.contenido);
          return { id };
        }
      }
    },
    Logger: { log() {} },
    LockService: {
      getScriptLock: () => ({ waitLock() {}, releaseLock() {} })
    },
    MailApp: {
      sendEmail(opciones) {
        if (falloPendiente) {
          falloPendiente = false;
          throw new Error('Fallo temporal de correo');
        }
        correosEnviados.push(opciones);
      }
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: clave => propiedades.get(clave) || null,
        setProperty: (clave, valor) => propiedades.set(clave, valor)
      })
    },
    ScriptApp: { getOAuthToken: () => 'oauth-token' },
    Utilities: {
      sleep: milisegundos => esperasFirestore.push(milisegundos),
      DigestAlgorithm: { SHA_256: 'SHA-256' },
      Charset: { UTF_8: 'UTF-8' },
      newBlob(contenido, contentType, nombre) {
        const blob = crearBlobPrueba(nombre);
        blob.contenido = contenido;
        blob.contentType = contentType;
        return blob;
      },
      computeDigest(_algoritmo, valor) {
        return [...createHash('sha256').update(valor).digest()];
      },
      base64EncodeWebSafe(bytes) {
        return Buffer.from(bytes.map(byte => byte & 255))
          .toString('base64')
          .replace(/\+/g, '-')
          .replace(/\//g, '_');
      },
      formatDate(fecha, zona, formato) {
        const opciones = zona === 'GMT'
          ? { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }
          : formato === 'yyyy'
            ? { timeZone: zona, year: 'numeric' }
            : formato === 'yyyy-MM-dd'
              ? { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit' }
              : { timeZone: zona, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
        const partes = new Intl.DateTimeFormat('en-CA', opciones).formatToParts(fecha);
        const valores = Object.fromEntries(partes.map(parte => [parte.type, parte.value]));
        if (formato === 'yyyy') return valores.year;
        if (formato === 'yyyy-MM-dd') return `${valores.year}-${valores.month}-${valores.day}`;
        if (formato === 'HH:mm') return `${valores.hour}:${valores.minute}`;
        return `${valores.year}/${valores.month}/${valores.day}`;
      }
    },
    UrlFetchApp: {
      fetch(url, opciones) {
        if (url.includes('www.googleapis.com/drive/v3/files/')) {
          const blob = crearBlobPrueba();
          blobsExportados.push(blob);
          return respuesta(200, {}, blob);
        }
        const root = '/documents';
        const index = url.indexOf(root);
        const ruta = url.slice(index + root.length);
        if (opciones.method === 'get' && fallosFirestore429Pendientes > 0) {
          fallosFirestore429Pendientes -= 1;
          return respuesta(429, {
            error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' }
          });
        }
        if (ruta.endsWith(':beginTransaction')) {
          siguienteTransaccion += 1;
          return respuesta(200, { transaction: `tx-${siguienteTransaccion}` });
        }
        if (ruta.endsWith(':commit')) {
          const cuerpo = JSON.parse(opciones.payload);
          for (const escritura of cuerpo.writes) {
            const nombre = escritura.update.name.split('/documents/')[1];
            const existente = radicados.get(nombre);
            if (escritura.currentDocument?.exists === false && existente) {
              return respuesta(409, { error: { status: 'ALREADY_EXISTS' } });
            }
            const registro = {
              fields: escritura.update.fields,
              updateTime: new Date().toISOString()
            };
            radicados.set(nombre, registro);
          }
          return respuesta(200, {});
        }
        const rutaLimpia = ruta.split('?')[0].replace(/^\//, '');
        if (opciones.method === 'get') {
          const documento = radicados.get(rutaLimpia);
          return documento ? respuesta(200, documento) : respuesta(404, {});
        }
        if (opciones.method === 'patch') {
          const existente = radicados.get(rutaLimpia);
          const campos = JSON.parse(opciones.payload).fields;
          const documento = {
            fields: { ...existente.fields, ...campos },
            updateTime: new Date().toISOString()
          };
          radicados.set(rutaLimpia, documento);
          return respuesta(200, documento);
        }
        throw new Error(`Solicitud inesperada: ${opciones.method} ${ruta}`);
      }
    }
  };

  function respuesta(codigo, cuerpo, blob) {
    return {
      getResponseCode: () => codigo,
      getContentText: () => JSON.stringify(cuerpo),
      getBlob: () => blob
    };
  }

  vm.runInNewContext(script, contexto);
  return {
    contexto,
    correosEnviados,
    correosReenviados,
    radicados,
    propiedades,
    correoBuzon,
    mensaje,
    mensajeMarcadoLeido: () => mensajeMarcadoLeido,
    archivosDrive,
    documentosTemporales,
    insercionesDrive,
    blobsExportados,
    htmlImportados,
    esperasFirestore
  };
}

function crearBlobPrueba(nombre = '') {
  return {
    nombre,
    contenido: '',
    contentType: '',
    setContentType(valor) {
      this.contentType = valor;
    },
    setName(valor) {
      this.nombre = valor;
    }
  };
}

function adjuntoPdf(nombre) {
  return {
    getName: () => nombre,
    getBytes: () => [...Buffer.from('%PDF-1.7')],
    copyBlob: () => crearBlobPrueba()
  };
}

test('registra el correo con el consecutivo anual y envía el acuse con membrete', () => {
  const entorno = crearEntorno();

  entorno.contexto.procesarCorreosContactenos();

  const registro = datosFirestore(entorno.radicados.get('radicados/R-2026-04381').fields);
  assert.equal(registro.origenSolicitud, 'recepcion');
  assert.equal(registro.estado, 'PENDIENTE_GESTION');
  assert.equal(registro.tipoCanal, 'Virtual');
  assert.equal(registro.numeroSecuencia, 4381);
  assert.equal(registro.notificacionRespuestaContacto, 'ciudadano@example.com');
  assert.equal(registro.observaciones, 'Solicito información sobre <mi trámite>.');
  assert.equal(registro.pdfAdjuntosCorreo.length, 1);
  assert.equal(registro.pdfAdjuntosCorreo[0].nombre, 'Correo recibido.pdf');
  assert.match(registro.pdfUrl, /drive\.google\.com\/file/);
  assert.equal(entorno.archivosDrive.size, 1);
  assert.equal(entorno.blobsExportados.length, 1);
  assert.equal(entorno.documentosTemporales.size, 0);
  assert.equal(entorno.insercionesDrive.length, 1);
  assert.ok(entorno.insercionesDrive[0].metadata.title);
  assert.equal(entorno.insercionesDrive[0].metadata.mimeType, 'application/vnd.google-apps.document');
  assert.equal(entorno.insercionesDrive[0].metadata.parents[0].id, '1yRe1EEuSPXrv-ssv_qmpuY6oKmSxsRDw');
  assert.equal(entorno.insercionesDrive[0].opciones.convert, true);
  assert.equal(entorno.insercionesDrive[0].opciones.fields, 'id');
  assert.match(entorno.htmlImportados[0], /Solicito información sobre &lt;mi trámite&gt;\./);
  assert.match(entorno.archivosDrive.values().next().value.nombre, /_mensaje\.pdf$/);
  assert.equal(entorno.correosEnviados.length, 1);
  assert.equal(entorno.correosEnviados[0].to, 'ciudadano@example.com');
  assert.equal(entorno.correosEnviados[0].subject, 'Acuse de recibo - R-2026-04381');
  assert.equal(entorno.correosReenviados.length, 0);
  assert.match(entorno.correosEnviados[0].htmlBody, /R-2026-04381/);
  assert.match(entorno.correosEnviados[0].htmlBody, /&lt;img src=x&gt;/);
  assert.equal(entorno.mensajeMarcadoLeido(), true);
  assert.equal(datosFirestore(entorno.radicados.get(
    `correoContactenos/${entorno.contexto.Utilities.base64EncodeWebSafe(
      entorno.contexto.Utilities.computeDigest('SHA-256', 'gmail-message-1', 'UTF-8')
    ).replace(/=+$/g, '')}`
  ).fields).correoEnviado, true);
});

test('reintenta lecturas de Firestore ante HTTP 429 con espera exponencial', () => {
  const entorno = crearEntorno({ fallosFirestore429: 2 });

  entorno.contexto.procesarCorreosContactenos();

  assert.equal(entorno.esperasFirestore.length, 2);
  assert.ok(entorno.esperasFirestore[0] >= 1000);
  assert.ok(entorno.esperasFirestore[1] >= 2000);
  assert.equal(entorno.correosEnviados.length, 1);
  assert.equal(entorno.radicados.has('radicados/R-2026-04381'), true);
});

test('reintenta el acuse fallido sin crear un segundo radicado', () => {
  const entorno = crearEntorno({
    falloPrimerEnvio: true,
    adjuntos: [adjuntoPdf('solicitud.pdf')]
  });

  assert.throws(() => entorno.contexto.procesarCorreosContactenos(), /Fallo temporal de correo/);
  entorno.contexto.procesarCorreosContactenos();

  assert.equal(entorno.radicados.has('radicados/R-2026-04381'), true);
  assert.equal(entorno.radicados.has('radicados/R-2026-04382'), false);
  assert.equal(entorno.correosEnviados.length, 1);
  assert.equal(entorno.archivosDrive.size, 1);
  assert.equal(entorno.mensajeMarcadoLeido(), true);
});

test('reenvía una sola vez a Tránsito si el asunto o cuerpo contiene la palabra', () => {
  const entorno = crearEntorno({
    asunto: 'Reporte de movilidad',
    cuerpoTexto: 'Se solicita orientación sobre el tránsito municipal y el juzgado.'
  });

  entorno.contexto.procesarCorreosContactenos();

  assert.deepEqual(entorno.correosReenviados, ['pqrstransito@arjona-bolivar.gov.co']);
  const hash = entorno.contexto.Utilities.base64EncodeWebSafe(
    entorno.contexto.Utilities.computeDigest('SHA-256', 'gmail-message-1', 'UTF-8')
  ).replace(/=+$/g, '');
  const seguimiento = datosFirestore(entorno.radicados.get(`correoContactenos/${hash}`).fields);
  assert.equal(seguimiento.correoTransitoEnviado, true);
  assert.equal(seguimiento.correoTransitoDestinatario, 'pqrstransito@arjona-bolivar.gov.co');
  assert.equal(entorno.mensajeMarcadoLeido(), true);
  entorno.propiedades.set('CONTACTENOS_LAST_CHECK_MS', '1');
  entorno.contexto.procesarCorreosContactenos();
  assert.deepEqual(entorno.correosReenviados, ['pqrstransito@arjona-bolivar.gov.co']);
  assert.equal(entorno.correosEnviados.length, 1);
});

test('reenvía una sola vez a Jurídica y Notificación Judicial si dice juzgado sin tránsito', () => {
  const entorno = crearEntorno({ asunto: 'Solicitud dirigida al JUZGADO' });
  const destinatarios = [
    'juridica@arjona-bolivar.gov.co',
    'notificacionjudicial@arjona-bolivar.gov.co'
  ];

  entorno.contexto.procesarCorreosContactenos();

  assert.deepEqual(entorno.correosReenviados, destinatarios);
  const hash = entorno.contexto.Utilities.base64EncodeWebSafe(
    entorno.contexto.Utilities.computeDigest('SHA-256', 'gmail-message-1', 'UTF-8')
  ).replace(/=+$/g, '');
  const seguimiento = datosFirestore(entorno.radicados.get(`correoContactenos/${hash}`).fields);
  assert.equal(seguimiento.correoJuzgadoJuridicaEnviado, true);
  assert.equal(seguimiento.correoJuzgadoJuridicaDestinatario, destinatarios[0]);
  assert.equal(seguimiento.correoJuzgadoNotificacionEnviado, true);
  assert.equal(seguimiento.correoJuzgadoNotificacionDestinatario, destinatarios[1]);
  entorno.propiedades.set('CONTACTENOS_LAST_CHECK_MS', '1');
  entorno.contexto.procesarCorreosContactenos();
  assert.deepEqual(entorno.correosReenviados, destinatarios);
  assert.equal(entorno.correosEnviados.length, 1);
});

test('si ya se envió a un destinatario judicial, el reintento no envía a ninguno otra vez', () => {
  const destinatarioJuridica = 'juridica@arjona-bolivar.gov.co';
  const destinatarioNotificacion = 'notificacionjudicial@arjona-bolivar.gov.co';
  const entorno = crearEntorno({
    cuerpoTexto: 'Comunicación para el juzgado.',
    falloPrimerReenvioA: destinatarioNotificacion
  });

  assert.throws(
    () => entorno.contexto.procesarCorreosContactenos(),
    /Fallo temporal de reenvío/
  );
  assert.deepEqual(entorno.correosReenviados, [destinatarioJuridica]);
  assert.equal(entorno.mensajeMarcadoLeido(), false);

  entorno.contexto.procesarCorreosContactenos();

  assert.deepEqual(entorno.correosReenviados, [destinatarioJuridica]);
  assert.equal(entorno.correosEnviados.length, 1);
  assert.equal(entorno.mensajeMarcadoLeido(), false);
});

test('no reenvía el correo judicial si el mensaje original ya iba dirigido a ambas dependencias', () => {
  const juridica = 'juridica@arjona-bolivar.gov.co';
  const notificacion = 'notificacionjudicial@arjona-bolivar.gov.co';
  const entorno = crearEntorno({
    asunto: 'Solicitud para el juzgado',
    cuerpoTexto: 'Solicito revisar la notificación judicial urgente.',
    to: `Contáctenos <contactenos@arjona.gov.co>, ${juridica}`,
    cc: `Notificación Judicial <${notificacion}>`
  });

  entorno.contexto.procesarCorreosContactenos();

  assert.deepEqual(entorno.correosReenviados, []);
  const hash = entorno.contexto.Utilities.base64EncodeWebSafe(
    entorno.contexto.Utilities.computeDigest('SHA-256', 'gmail-message-1', 'UTF-8')
  ).replace(/=+$/g, '');
  const seguimiento = datosFirestore(entorno.radicados.get(`correoContactenos/${hash}`).fields);
  assert.equal(seguimiento.correoJuzgadoJuridicaEnviado, true);
  assert.equal(seguimiento.correoJuzgadoNotificacionEnviado, true);
  assert.equal(entorno.mensajeMarcadoLeido(), true);
});

test('reenvía solo a la dependencia judicial que no estaba incluida en el original', () => {
  const juridica = 'juridica@arjona-bolivar.gov.co';
  const notificacion = 'notificacionjudicial@arjona-bolivar.gov.co';
  const entorno = crearEntorno({
    asunto: 'Solicitud para el juzgado',
    cuerpoTexto: 'Favor revisar el oficio judicial.',
    to: juridica
  });

  entorno.contexto.procesarCorreosContactenos();

  assert.deepEqual(entorno.correosReenviados, [notificacion]);
  const hash = entorno.contexto.Utilities.base64EncodeWebSafe(
    entorno.contexto.Utilities.computeDigest('SHA-256', 'gmail-message-1', 'UTF-8')
  ).replace(/=+$/g, '');
  const seguimiento = datosFirestore(entorno.radicados.get(`correoContactenos/${hash}`).fields);
  assert.equal(seguimiento.correoJuzgadoJuridicaEnviado, true);
  assert.equal(seguimiento.correoJuzgadoNotificacionEnviado, true);
  assert.equal(entorno.mensajeMarcadoLeido(), true);
});

test('no reenvía a Tránsito si el mensaje original ya lo incluía como destinatario', () => {
  const transito = 'pqrstransito@arjona-bolivar.gov.co';
  const entorno = crearEntorno({
    asunto: 'Reporte de movilidad',
    cuerpoTexto: 'Se solicita orientación sobre el tránsito municipal.',
    bcc: `PQR Tránsito <${transito}>`
  });

  entorno.contexto.procesarCorreosContactenos();

  assert.deepEqual(entorno.correosReenviados, []);
  const hash = entorno.contexto.Utilities.base64EncodeWebSafe(
    entorno.contexto.Utilities.computeDigest('SHA-256', 'gmail-message-1', 'UTF-8')
  ).replace(/=+$/g, '');
  const seguimiento = datosFirestore(entorno.radicados.get(`correoContactenos/${hash}`).fields);
  assert.equal(seguimiento.correoTransitoEnviado, true);
  assert.equal(seguimiento.correoTransitoDestinatario, transito);
  assert.equal(entorno.mensajeMarcadoLeido(), true);
});

test('mantiene sin leer los correos de remitentes del dominio institucional', () => {
  const entorno = crearEntorno({
    from: 'Secretaría de Hacienda <hacienda@arjona-bolivar.gov.co>'
  });

  entorno.contexto.procesarCorreosContactenos();

  assert.equal(entorno.correosEnviados.length, 1);
  assert.equal(entorno.mensajeMarcadoLeido(), false);
});

test('guarda todos los PDF válidos en Drive y los asocia al radicado pendiente', () => {
  const entorno = crearEntorno({
    adjuntos: [
      adjuntoPdf('solicitud.pdf'),
      adjuntoPdf('anexo.pdf'),
      {
        getName: () => 'imagen.jpg',
        getBytes: () => [...Buffer.from('not a PDF')]
      }
    ]
  });

  entorno.contexto.procesarCorreosContactenos();

  const registro = datosFirestore(entorno.radicados.get('radicados/R-2026-04381').fields);
  assert.equal(entorno.archivosDrive.size, 2);
  assert.equal(registro.pdfAdjuntosCorreo.length, 2);
  assert.deepEqual(registro.pdfAdjuntosCorreo.map(adjunto => adjunto.nombre), [
    'solicitud.pdf',
    'anexo.pdf'
  ]);
  assert.equal(registro.pdfUrl, registro.pdfAdjuntosCorreo[0].url);
  assert.equal(registro.pdfNombre, 'solicitud.pdf');
  assert.equal(entorno.blobsExportados.length, 0);
});

test('incluye el contenido HTML del correo cuando no hay versión de texto', () => {
  const entorno = crearEntorno({
    cuerpoTexto: '',
    cuerpoHtml: '<p>Contenido <strong>importante</strong></p><script>alert(1)</script>'
  });

  entorno.contexto.procesarCorreosContactenos();

  assert.match(entorno.htmlImportados[0], /Contenido\s+importante/);
  assert.doesNotMatch(entorno.htmlImportados[0], /<script|alert\(1\)/);
  assert.equal(entorno.archivosDrive.size, 1);
});

test('omite mensajes generados automáticamente para evitar ciclos de respuesta', () => {
  const entorno = crearEntorno({ autoSubmitted: 'auto-replied' });

  entorno.contexto.procesarCorreosContactenos();

  assert.equal(entorno.correosEnviados.length, 0);
  assert.equal(entorno.radicados.has('radicados/R-2026-04381'), false);
  assert.equal(entorno.mensajeMarcadoLeido(), false);
});
