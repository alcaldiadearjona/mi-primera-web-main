var EMAIL_NOTIFICATIONS_VERSION = "email-notifications-17";
var PQRS_APP_URL = "https://alcaldia-municipal-de-arjona.vercel.app/";
var ESCUDO_URL = "https://alcaldia-municipal-de-arjona.vercel.app/assets/images/escudo-alcaldia-sin-fondo.png";

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({
    version: EMAIL_NOTIFICATIONS_VERSION,
    status: "ok"
  })).setMimeType(ContentService.MimeType.JSON);
}

function responderEliminacionArchivo(status, message) {
  return ContentService.createTextOutput(JSON.stringify({
    status: status,
    message: message
  })).setMimeType(ContentService.MimeType.JSON);
}

function extraerIdArchivoDrive(url) {
  var texto = typeof url === "string" ? url.trim() : "";
  var coincidenciaUrl = texto.match(
    /^https:\/\/drive\.google\.com(?::443)?(\/[^?#]*)(?:\?([^#]*))?(?:#.*)?$/i
  );
  if (!coincidenciaUrl) return "";

  var ruta = coincidenciaUrl[1];
  var coincidenciaArchivo = ruta.match(
    /^\/file\/d\/([A-Za-z0-9_-]{25,})(?:\/(?:view|edit|preview))?\/?$/i
  );
  if (coincidenciaArchivo) return coincidenciaArchivo[1];
  if (ruta.toLowerCase() !== "/uc" && ruta.toLowerCase() !== "/open") return "";

  var parametros = (coincidenciaUrl[2] || "").split("&");
  var ids = [];
  for (var i = 0; i < parametros.length; i++) {
    var partes = parametros[i].split("=");
    var nombre;
    var valor;
    try {
      nombre = decodeURIComponent(partes[0].replace(/\+/g, " ")).toLowerCase();
      valor = decodeURIComponent((partes[1] || "").replace(/\+/g, " "));
    } catch (error) {
      return "";
    }
    if (nombre === "id") ids.push(valor);
  }

  return ids.length === 1 && /^[A-Za-z0-9_-]{25,}$/.test(ids[0]) ? ids[0] : "";
}

function eliminarArchivo(pdfUrl) {
  if (!pdfUrl) {
    return responderEliminacionArchivo("error", "No se proporcionó la URL del archivo");
  }

  var fileId = extraerIdArchivoDrive(pdfUrl);
  if (!fileId) {
    return responderEliminacionArchivo("error", "ID de archivo no válido");
  }

  var archivo = DriveApp.getFileById(fileId);
  if (archivo.getMimeType() === "application/vnd.google-apps.folder") {
    return responderEliminacionArchivo("error", "No se puede eliminar una carpeta");
  }

  archivo.setTrashed(true);
  return responderEliminacionArchivo("success", "Archivo eliminado de Drive");
}

var MANAGEMENT_PDF_LIBRARY_MARKER = "PQRS_MANAGEMENT_PDF_LIBRARY";

function listarOficiosGestion(folderId) {
  var archivos = [];
  var iterador = DriveApp.getFolderById(folderId).getFiles();
  while (iterador.hasNext()) {
    var archivo = iterador.next();
    var nombreArchivo = String(archivo.getName() || "");
    var coincidencia = nombreArchivo.match(
      /^OficioGestion_\d+_\d+_(.+\.pdf)$/i
    );
    var esPdfBiblioteca = archivo.getDescription
      && archivo.getDescription() === MANAGEMENT_PDF_LIBRARY_MARKER;
    if ((!esPdfBiblioteca && !coincidencia) || archivo.getMimeType() !== "application/pdf") continue;
    archivos.push({
      name: esPdfBiblioteca ? nombreArchivo : coincidencia[1],
      url: archivo.getUrl(),
      fechaCarga: archivo.getDateCreated().getTime()
    });
  }
  archivos.sort(function(a, b) {
    return b.fechaCarga - a.fechaCarga || a.name.localeCompare(b.name);
  });
  return archivos.map(function(archivo) {
    return { name: archivo.name, url: archivo.url };
  });
}

function doPost(e) {
  var etapaSolicitud = "recibiendo la solicitud";
  try {
    var FOLDER_ID = "1yRe1EEuSPXrv-ssv_qmpuY6oKmSxsRDw";
    etapaSolicitud = "leyendo el contenido de la solicitud";
    var data = JSON.parse(e.postData.contents);

    if (data.action === "notification") {
      return enviarNotificacionCorreo(data);
    }

    // ACCIÓN 1: ELIMINAR ARCHIVO DE DRIVE
    if (data.action === "delete") {
      return eliminarArchivo(data.pdfUrl);
    }

    function valorCampoFirestore(campo) {
      if (!campo) return null;
      if (Object.prototype.hasOwnProperty.call(campo, "stringValue")) return campo.stringValue;
      if (Object.prototype.hasOwnProperty.call(campo, "booleanValue")) return campo.booleanValue;
      if (Object.prototype.hasOwnProperty.call(campo, "integerValue")) return Number(campo.integerValue);
      if (Object.prototype.hasOwnProperty.call(campo, "doubleValue")) return Number(campo.doubleValue);
      if (Object.prototype.hasOwnProperty.call(campo, "nullValue")) return null;
      if (campo.arrayValue) {
        return (campo.arrayValue.values || []).map(valorCampoFirestore);
      }
      if (campo.mapValue) {
        return objetoFirestore(campo.mapValue.fields || {});
      }
      return null;
    }

    function objetoFirestore(campos) {
      return Object.keys(campos).reduce(function(resultado, clave) {
        resultado[clave] = valorCampoFirestore(campos[clave]);
        return resultado;
      }, {});
    }

    function obtenerTokenFirebase(data) {
      var token = String(data.idToken || "");
      var uid = String(data.uid || "");
      if (!token || !uid) throw new Error("La sesión de Firebase no es válida.");
      return { token: token, uid: uid };
    }

    function obtenerDocumentoFirestore(ruta, token) {
      var url = "https://firestore.googleapis.com/v1/projects/pqrsalcaldiaarjona/databases/(default)/documents/" + ruta;
      var respuesta = UrlFetchApp.fetch(url, {
        headers: { Authorization: "Bearer " + token },
        muteHttpExceptions: true
      });
      var codigo = respuesta.getResponseCode();
      var cuerpo = respuesta.getContentText();
      if (codigo < 200 || codigo >= 300) {
        throw new Error(codigo === 404
          ? "No se encontró el registro para notificar."
          : "Firebase no autorizó la validación del registro (" + codigo + ").");
      }
      return objetoFirestore((JSON.parse(cuerpo).fields) || {});
    }

    function validarSesionAdministrador(solicitud) {
      var sesion = obtenerTokenFirebase(solicitud);
      var perfil = obtenerDocumentoFirestore("usuarios/" + sesion.uid, sesion.token);
      if (perfil.rol !== "administrador") {
        throw new Error("Solo el rol Administrador puede consultar o subir estos PDF.");
      }
    }

    if (data.action === "listManagementPdfs") {
      validarSesionAdministrador(data);
      return ContentService.createTextOutput(JSON.stringify({
        version: EMAIL_NOTIFICATIONS_VERSION,
        status: "success",
        files: listarOficiosGestion(FOLDER_ID)
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "uploadManagementPdf") {
      validarSesionAdministrador(data);
      if (
        data.mimeType !== "application/pdf"
        || !/^[^\\/]+\.pdf$/i.test(String(data.nombreArchivo || ""))
        || !data.archivoBase64
      ) {
        throw new Error("El archivo de biblioteca debe ser un PDF válido.");
      }
    }

    if (data.action === "uploadCitizenPdf" || data.action === "uploadReceptionPdf") {
      if (
        data.mimeType !== "application/pdf"
        || !/^[a-zA-Z0-9_-]{20,100}$/.test(String(data.uploadId || ""))
        || !/\.pdf$/i.test(String(data.nombreArchivo || ""))
        || !data.archivoBase64
      ) {
        throw new Error("El PDF de la solicitud no es válido.");
      }
    }

    if (data.action === "renameRadicadoPdf") {
      var sesionPdf = obtenerTokenFirebase(data);
      var radicadoPdf = String(data.radicado || "");
      var idRegistroPdf = String(data.idRegistro || radicadoPdf);
      var uploadIdPdf = String(data.uploadId || "");
      if (!/^R-[0-9]{4}-[0-9]{5}$/.test(radicadoPdf)
        || !/^[a-zA-Z0-9_-]{1,150}$/.test(idRegistroPdf)
        || !/^[a-zA-Z0-9_-]{20,100}$/.test(uploadIdPdf)) {
        throw new Error("El radicado o identificador de carga no es válido.");
      }
      var registroPdf = obtenerDocumentoFirestore(
        "radicados/" + idRegistroPdf,
        sesionPdf.token
      );
      if (registroPdf.radicado !== radicadoPdf) {
        throw new Error("El radicado no coincide con el registro seleccionado.");
      }

      var urlPdfRegistro = "";
      var nombreOriginalPdf = "";
      if (registroPdf.origenSolicitud === "ciudadano") {
        if (registroPdf.ciudadanoUid !== sesionPdf.uid) {
          throw new Error("La solicitud no pertenece a esta cuenta.");
        }
        urlPdfRegistro = registroPdf.pdfCiudadanoUrl;
        nombreOriginalPdf = String(registroPdf.pdfCiudadanoNombre || "solicitud.pdf");
      } else if (registroPdf.origenSolicitud === "recepcion") {
        var perfilPdf = obtenerDocumentoFirestore("usuarios/" + sesionPdf.uid, sesionPdf.token);
        var esAdministradorPdf = perfilPdf.rol === "administrador"
          || (
            perfilPdf.rol === "funcionario"
            && perfilPdf.dependencia === "Control Interno"
          );
        if (!esAdministradorPdf) {
          throw new Error("Solo el Administrador puede renombrar el PDF de una recepción.");
        }
        urlPdfRegistro = registroPdf.pdfUrl;
        nombreOriginalPdf = String(registroPdf.pdfNombre || "solicitud.pdf");
      } else {
        throw new Error("Este tipo de solicitud no admite renombrar el PDF.");
      }

      var idArchivoPdf = extraerIdArchivoDrive(urlPdfRegistro);
      if (!idArchivoPdf) throw new Error("El PDF asociado al radicado no es válido.");
      var archivoCiudadano = DriveApp.getFileById(idArchivoPdf);
      if (archivoCiudadano.getDescription() !== "PQRS_RADICADO_UPLOAD:" + uploadIdPdf) {
        throw new Error("El PDF no corresponde a la carga de este radicado.");
      }
      if (!/\.pdf$/i.test(nombreOriginalPdf) || /[\\/]/.test(nombreOriginalPdf)) {
        throw new Error("El nombre original del PDF no es válido.");
      }
      archivoCiudadano.setName(
        "Radicado_" + radicadoPdf + "_" + uploadIdPdf + "_" + nombreOriginalPdf
      );
      return ContentService.createTextOutput(JSON.stringify({
        status: "success",
        uploadId: uploadIdPdf
      })).setMimeType(ContentService.MimeType.JSON);
    }

    function dependenciaNombreCorreo(dependencia) {
      var correos = {
        "secretaria de gobierno": "gobierno@arjona-bolivar.gov.co",
        "secretaria de planeacion": "planeacion@arjona-bolivar.gov.co",
        "oficina de gestion del riesgo y desastres": "riesgos@arjona-bolivar.gov.co",
        "oficina de desarrollo social": "desarrollosocial@arjona-bolivar.gov.co",
        "secretaria de salud": "salud@arjona-bolivar.gov.co",
        "control interno": "controlinterno@arjona-bolivar.gov.co",
        "oficina juridica": "juridica@arjona-bolivar.gov.co",
        "despacho del alcalde": "alcaldia@arjona-bolivar.gov.co",
        "secretaria de umata": "umata@arjona-bolivar.gov.co",
        "secretaria de educacion": "educacion@arjona-bolivar.gov.co",
        "secretaria de hacienda": "hacienda@arjona-bolivar.gov.co",
        "sisben": "sisben@arjona-bolivar.gov.co",
        "talento humano": "talentohumano@arjona-bolivar.gov.co",
        "secretaria de transito y transporte": "direcciondetransito@arjona-bolivar.gov.co",
        "gestion social": "gestionsocialalcaldiaarjona@gmail.com"
      };
      var dependenciaNormalizada = String(dependencia || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim()
        .replace(/\s+/g, " ");
      return correos[dependenciaNormalizada] || "";
    }

    function formatearFechaCorreo(fecha) {
      if (!fecha) return "No disponible";
      var texto = String(fecha);
      var fechaSoloDia = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (fechaSoloDia) {
        return [fechaSoloDia[3], fechaSoloDia[2], fechaSoloDia[1]].join("/");
      }
      var valor = new Date(fecha);
      if (isNaN(valor.getTime())) return String(fecha);
      var fechaBogota = new Date(valor.toLocaleString("en-US", { timeZone: "America/Bogota" }));
      return [
        String(fechaBogota.getDate()).padStart(2, "0"),
        String(fechaBogota.getMonth() + 1).padStart(2, "0"),
        fechaBogota.getFullYear()
      ].join("/") + " " + [
        String(fechaBogota.getHours()).padStart(2, "0"),
        String(fechaBogota.getMinutes()).padStart(2, "0")
      ].join(":");
    }

    function escaparHtmlCorreo(valor) {
      return String(valor || "No disponible")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function crearFilaDetalleCorreo(etiqueta, valor) {
      return '<tr>'
        + '<td style="padding:8px 10px;background:#f3f4f6;border:1px solid #d1d5db;color:#243447;font-size:15px;font-weight:bold;vertical-align:top;white-space:nowrap;">'
        + escaparHtmlCorreo(etiqueta)
        + '</td>'
        + '<td style="padding:8px 10px;border:1px solid #d1d5db;color:#243447;font-size:15px;line-height:1.5;vertical-align:top;">'
        + escaparHtmlCorreo(valor)
        + '</td>'
        + '</tr>';
    }

    function crearHtmlNotificacionCorreo(tipo, registro, dependenciaDestino, mensaje, fechaEvento, dependenciaEvento) {
      var eventos = {
        "nueva-solicitud": {
          titulo: "NUEVA SOLICITUD DE VENTANILLA",
          etiqueta: "NUEVA SOLICITUD",
          color: "#166534",
          fondo: "#f0fdf4",
          borde: "#86efac"
        },
        "remision": {
          titulo: "REMISIÓN POR COMPETENCIA",
          etiqueta: "POR GESTIONAR",
          color: "#b45309",
          fondo: "#fffbeb",
          borde: "#fcd34d"
        },
        "recibida": {
          titulo: "REMISIÓN RECIBIDA",
          etiqueta: "RECIBIDA",
          color: "#166534",
          fondo: "#f0fdf4",
          borde: "#86efac"
        },
        "rechazo": {
          titulo: "REMISIÓN RECHAZADA",
          etiqueta: "RECHAZADA",
          color: "#b91c1c",
          fondo: "#fef2f2",
          borde: "#fca5a5"
        }
      };
      var evento = eventos[tipo] || {
        titulo: "ACTUALIZACIÓN DE RADICADO",
        etiqueta: "NOTIFICACIÓN",
        color: "#166534",
        fondo: "#f0fdf4",
        borde: "#86efac"
      };
      var fecha = formatearFechaCorreo(
        fechaEvento
          || registro.fechaRemisionCompetencia
          || registro.fechaHoraRadicacion
          || registro.fechaRadicacion
      );
      var filas = [
        crearFilaDetalleCorreo("Remitente:", registro.remitente),
        crearFilaDetalleCorreo("Asunto:", registro.asunto),
        crearFilaDetalleCorreo("Fecha:", fecha),
        crearFilaDetalleCorreo("Radicado:", registro.radicado || "Sin número")
      ];
      if (tipo === "rechazo") {
        filas.push(
          crearFilaDetalleCorreo("Dependencia que rechazó:", dependenciaEvento),
          crearFilaDetalleCorreo("Dependencia de origen:", dependenciaDestino)
        );
      } else if (tipo === "recibida") {
        filas.push(
          crearFilaDetalleCorreo("Dependencia que recibió:", dependenciaEvento),
          crearFilaDetalleCorreo("Dependencia de origen:", dependenciaDestino)
        );
      } else if (tipo === "remision") {
        filas.push(
          crearFilaDetalleCorreo("Dependencia que remite:", registro.dependencia || "No disponible"),
          crearFilaDetalleCorreo("Dependencia destinataria:", dependenciaDestino)
        );
      } else {
        filas.push(crearFilaDetalleCorreo("Dependencia destinataria:", dependenciaDestino));
      }
      if (tipo !== "rechazo" && tipo !== "recibida"
        && registro.dependencia && registro.dependencia !== dependenciaDestino) {
        filas.push(crearFilaDetalleCorreo("Dependencia de origen:", registro.dependencia));
      }
      var indicadorEvento = '<img src="' + escaparHtmlCorreo(ESCUDO_URL)
        + '" alt="Escudo de Arjona" width="72" style="display:block;width:72px;height:auto;border:0;">';

      return '<div style="margin:0;padding:24px 12px;background:#f3f6f4;font-family:Arial,Helvetica,sans-serif;color:#243447;">'
        + '<div style="max-width:560px;margin:0 auto;border:1px solid #d1d5db;background:#ffffff;">'
        + '<div style="padding:16px 18px 8px;">'
        + '<div style="padding:16px;border:1px solid ' + evento.borde + ';border-radius:8px;background:' + evento.fondo + ';">'
        + '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;"><tr>'
        + '<td style="padding-right:10px;vertical-align:middle;">'
        + '<div style="color:' + evento.color + ';font-size:22px;font-weight:800;line-height:1.2;">'
        + escaparHtmlCorreo(evento.titulo)
        + '</div>'
        + '<div style="margin-top:6px;color:#243447;font-size:15px;line-height:1.4;">'
        + escaparHtmlCorreo(mensaje)
        + '</div></td>'
        + '<td style="width:1%;text-align:right;vertical-align:middle;white-space:nowrap;">'
        + indicadorEvento
        + '</td></tr></table></div>'
        + '<div style="margin-top:14px;font-size:16px;letter-spacing:.5px;color:#166534;font-weight:700;">ALCALDÍA MUNICIPAL DE ARJONA · VENTANILLA ÚNICA</div>'
        + '<p style="margin:12px 0 8px;color:#243447;font-size:17px;">Cordial saludo,</p>'
        + '<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid #d1d5db;border-collapse:collapse;">'
        + filas.join("")
        + '</table>'
        + '<div style="margin:18px 0 12px;text-align:center;">'
        + '<a href="' + escaparHtmlCorreo(PQRS_APP_URL) + '" style="display:inline-block;padding:10px 24px;border-radius:5px;background:#166534;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;">'
        + 'Gestionar en la App'
        + '</a></div>'
        + '<p style="margin:14px 0 8px;color:#64748b;font-size:12px;line-height:1.5;">'
        + 'Ingresa al sistema PQRS para consultar el detalle y realizar las acciones correspondientes.'
        + '</p></div>'
        + '<div style="padding:8px 12px;background:#f3f4f6;text-align:center;color:#64748b;font-size:10px;line-height:1.5;">'
        + 'Este es un mensaje automático, por favor no responder a este correo.<br>'
        + 'Alcaldía de Arjona © ' + new Date().getFullYear() + '. Todos los derechos reservados.'
        + '</div></div></div>';
    }

    function enviarCorreoDependencia(tipo, registro, dependenciaDestino, eventoId, fechaEvento, dependenciaEvento) {
      var correo = dependenciaNombreCorreo(dependenciaDestino);
      if (!correo) return "unconfigured";

      var clave = ["notificacion", tipo, eventoId, dependenciaDestino].join(":");
      var bloqueo = LockService.getScriptLock();
      bloqueo.waitLock(10000);
      try {
        var propiedades = PropertiesService.getScriptProperties();
        if (propiedades.getProperty(clave)) return "already-sent";

        var radicado = String(registro.radicado || "Sin número");
        var asunto;
        var mensaje;
        if (tipo === "nueva-solicitud") {
          asunto = "Nueva solicitud de Ventanilla - " + radicado;
          mensaje = "Ventanilla cargó una nueva solicitud para " + dependenciaDestino + ".";
        } else if (tipo === "remision") {
          asunto = "Nueva remisión por competencia - " + radicado;
          mensaje = "La dependencia " + (registro.dependencia || "de origen")
            + " remitió un oficio por competencia a " + dependenciaDestino + ".";
        } else if (tipo === "recibida") {
          asunto = "Remisión por competencia recibida - " + radicado;
          mensaje = "La dependencia " + dependenciaEvento
            + " recibió la remisión por competencia enviada por " + dependenciaDestino + ".";
        } else {
          asunto = "Remisión por competencia rechazada - " + radicado;
          mensaje = "La dependencia " + dependenciaEvento
            + " rechazó la remisión por competencia enviada por " + dependenciaDestino + ".";
        }

        var detalleDependencias;
        if (tipo === "rechazo") {
          detalleDependencias = "\nDependencia que rechazó: " + dependenciaEvento
            + "\nDependencia de origen: " + dependenciaDestino;
        } else if (tipo === "recibida") {
          detalleDependencias = "\nDependencia que recibió: " + dependenciaEvento
            + "\nDependencia de origen: " + dependenciaDestino;
        } else if (tipo === "remision") {
          detalleDependencias = "\nDependencia que remite: " + (registro.dependencia || "No disponible")
            + "\nDependencia destinataria: " + dependenciaDestino;
        } else {
          detalleDependencias = "\nDependencia destinataria: " + dependenciaDestino;
        }
        MailApp.sendEmail({
          to: correo,
          subject: asunto,
          body: mensaje
            + "\n\nRadicado: " + radicado
            + detalleDependencias
            + (registro.remitente ? "\nRemitente: " + registro.remitente : "")
            + (registro.asunto ? "\nAsunto: " + registro.asunto : "")
            + "\nFecha: " + formatearFechaCorreo(fechaEvento
              || registro.fechaRemisionCompetencia
              || registro.fechaHoraRadicacion
              || registro.fechaRadicacion)
            + "\nIngresa al sistema PQRS para consultar el detalle.",
          htmlBody: crearHtmlNotificacionCorreo(
            tipo,
            registro,
            dependenciaDestino,
            mensaje,
            fechaEvento,
            dependenciaEvento
          )
        });
        propiedades.setProperty(clave, new Date().toISOString());
        return "sent";
      } finally {
        bloqueo.releaseLock();
      }
    }

    function enviarCorreoRespuesta(data, sesion, perfil, funcionario, administrador) {
      var coleccion = String(data.coleccion || "radicados");
      if (coleccion !== "radicados" && coleccion !== "radicadosIAS") {
        throw new Error("La colección del radicado no está permitida.");
      }

      var idRegistro = String(data.id || "").trim();
      if (!idRegistro || idRegistro.indexOf("/") !== -1) {
        throw new Error("No se indicó un radicado válido para enviar la respuesta.");
      }

      var puedeGestionar = coleccion === "radicadosIAS"
        ? administrador || (funcionario && perfil.dependencia === "Oficina Juridica")
        : administrador;
      var registro = obtenerDocumentoFirestore(
        coleccion + "/" + encodeURIComponent(idRegistro),
        sesion.token
      );
      if (coleccion === "radicados" && funcionario && registro.dependencia === perfil.dependencia) {
        puedeGestionar = true;
      }
      if (!puedeGestionar) {
        throw new Error("No tienes permiso para enviar la respuesta de este radicado.");
      }
      if (registro.notificacionRespuestaTipo !== "Correo") {
        throw new Error("El ciudadano no seleccionó el correo como medio de notificación.");
      }
      if (registro.respuestaSoloEvidencia === true
        || registro.respuestaEnviarAlCiudadano !== true) {
        throw new Error("Esta respuesta fue marcada como evidencia y no se autorizó su envío.");
      }

      var destinatario = String(registro.notificacionRespuestaContacto || "").trim();
      if (destinatario.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destinatario)) {
        throw new Error("El correo de notificación del radicado no es válido.");
      }

      var archivosRespuesta = Array.isArray(registro.respuestaArchivos)
        ? registro.respuestaArchivos
        : [];
      if (!archivosRespuesta.length && registro.respuestaUrl) {
        archivosRespuesta = [{ url: registro.respuestaUrl }];
      }
      if (!archivosRespuesta.length || archivosRespuesta.length > 10) {
        throw new Error("La respuesta debe tener entre 1 y 10 archivos PDF.");
      }

      var adjuntos = [];
      var idsArchivos = [];
      var tamanoTotalAdjuntos = 0;
      archivosRespuesta.forEach(function(item, indice) {
        var urlArchivo = typeof item === "string"
          ? item
          : item && typeof item === "object"
            ? String(item.url || "")
            : "";
        var idArchivo = extraerIdArchivoDrive(urlArchivo);
        if (!idArchivo || idsArchivos.indexOf(idArchivo) !== -1) {
          throw new Error("Hay un archivo de respuesta con una URL no válida o duplicada.");
        }

        var archivo = DriveApp.getFileById(idArchivo);
        if (archivo.isTrashed() || archivo.getMimeType() !== "application/pdf") {
          throw new Error("Uno de los archivos de respuesta no está disponible como PDF.");
        }
        var carpetas = archivo.getParents();
        var perteneceACarpetaAplicacion = false;
        while (carpetas.hasNext()) {
          if (carpetas.next().getId() === FOLDER_ID) {
            perteneceACarpetaAplicacion = true;
            break;
          }
        }
        if (!perteneceACarpetaAplicacion) {
          throw new Error("Un PDF de respuesta no pertenece a la carpeta de archivos de la aplicación.");
        }

        var adjunto = archivo.getBlob();
        var bytesAdjunto = adjunto.getBytes();
        var firmaPdf = String.fromCharCode.apply(null, bytesAdjunto.slice(0, 5));
        if (firmaPdf !== "%PDF-") {
          throw new Error("Uno de los archivos de respuesta no tiene un formato PDF válido.");
        }
        tamanoTotalAdjuntos += bytesAdjunto.length;
        if (tamanoTotalAdjuntos > 25 * 1024 * 1024) {
          throw new Error("El tamaño total de los archivos adjuntos supera el límite de 25 MB.");
        }
        adjunto.setName(
          "Respuesta_" + String(registro.radicado || idRegistro) + "_" + (indice + 1) + ".pdf"
        );
        adjuntos.push(adjunto);
        idsArchivos.push(idArchivo);
      });

      var clave = ["respuesta-pdf", coleccion, idRegistro]
        .concat(idsArchivos.slice().sort())
        .join(":");
      var bloqueo = LockService.getScriptLock();
      bloqueo.waitLock(10000);
      try {
        var propiedades = PropertiesService.getScriptProperties();
        if (propiedades.getProperty(clave)) return "already-sent";

        var radicado = String(registro.radicado || "Sin número");
        MailApp.sendEmail({
          to: destinatario,
          subject: "Respuesta a su solicitud PQRS - " + radicado,
          body: "Cordial saludo.\n\nAdjuntamos la respuesta a su solicitud "
            + "con radicado " + radicado + ".\n\n"
            + "Alcaldía Municipal de Arjona",
          name: "Alcaldía Municipal de Arjona",
          attachments: adjuntos
        });
        propiedades.setProperty(clave, new Date().toISOString());
        return "sent";
      } finally {
        bloqueo.releaseLock();
      }
    }

    function enviarNotificacionCorreo(data) {
      var etapa = "validando la solicitud";
      try {
        var sesion = obtenerTokenFirebase(data);
        etapa = "validando el perfil en Firestore";
        var perfil = obtenerDocumentoFirestore("usuarios/" + encodeURIComponent(sesion.uid), sesion.token);
        var funcionario = perfil.rol === "funcionario";
        var ciudadano = perfil.rol === "ciudadano";
        var administrador = perfil.rol === "administrador"
          || (funcionario && perfil.dependencia === "Control Interno");
        if (!funcionario && !administrador && !ciudadano) {
          throw new Error("El perfil no está autorizado para notificar.");
        }

        var tipo = String(data.tipo || "");
        if (ciudadano && tipo !== "nueva-solicitud") {
          throw new Error("El perfil ciudadano solo puede notificar sus solicitudes.");
        }
        if (tipo === "respuesta") {
          etapa = "consultando y validando el radicado para enviar la respuesta";
          var resultadoRespuesta = enviarCorreoRespuesta(
            data,
            sesion,
            perfil,
            funcionario,
            administrador
          );
          return ContentService.createTextOutput(JSON.stringify({
            version: EMAIL_NOTIFICATIONS_VERSION,
            status: "success",
            sent: resultadoRespuesta === "sent" ? 1 : 0,
            alreadySent: resultadoRespuesta === "already-sent" ? 1 : 0,
            skipped: []
          })).setMimeType(ContentService.MimeType.JSON);
        }
        var registro;
        var enviados = 0;
        var duplicados = 0;
        var omitidos = [];
        if (tipo === "nueva-solicitud") {
          var ids = Array.isArray(data.ids) ? data.ids : [];
          if (!ids.length || ids.length > 20) throw new Error("La lista de solicitudes no es válida.");
          ids.forEach(function(id) {
            etapa = "consultando el radicado";
            var solicitud = obtenerDocumentoFirestore("radicados/" + encodeURIComponent(String(id)), sesion.token);
            if (ciudadano
              ? solicitud.origenSolicitud !== "ciudadano" || solicitud.ciudadanoUid !== sesion.uid
              : solicitud.origenSolicitud !== "ventanilla"
                || (!administrador && solicitud.dependencia !== perfil.dependencia)) {
              throw new Error("No tienes permiso para notificar esta solicitud.");
            }
            etapa = "enviando el correo a " + solicitud.dependencia;
            var resultadoCorreo = enviarCorreoDependencia(
              tipo,
              solicitud,
              solicitud.dependencia,
              id,
              solicitud.fechaHoraRadicacion || solicitud.fechaRadicacion
            );
            if (resultadoCorreo === "sent") enviados++;
            else if (resultadoCorreo === "already-sent") duplicados++;
            else omitidos.push(solicitud.dependencia);
          });
        } else if (tipo === "remision" || tipo === "recibida" || tipo === "rechazo") {
          var idRegistro = String(data.id || "");
          if (!idRegistro) throw new Error("No se indicó el radicado para notificar.");
          etapa = "consultando el radicado";
          registro = obtenerDocumentoFirestore("radicados/" + encodeURIComponent(idRegistro), sesion.token);

          if (tipo === "remision") {
            if ((!administrador && registro.dependencia !== perfil.dependencia)
              || !Array.isArray(registro.dependenciasDestino)) {
              throw new Error("No tienes permiso para notificar esta remisión.");
            }
            registro.dependenciasDestino.forEach(function(destino) {
              etapa = "enviando el correo a " + destino;
              var resultadoCorreo = enviarCorreoDependencia(
                tipo,
                registro,
                destino,
                registro.fechaRemisionCompetencia || idRegistro,
                registro.fechaRemisionCompetencia
              );
              if (resultadoCorreo === "sent") enviados++;
              else if (resultadoCorreo === "already-sent") duplicados++;
              else omitidos.push(destino);
            });
          } else {
            etapa = "validando el evento de recepción o rechazo";
            var listaEventos = tipo === "recibida"
              ? registro.recepcionesCompetencia
              : registro.rechazosCompetencia;
            var dependenciaEvento = String(data.dependencia || perfil.dependencia || "");
            if (!dependenciaEvento
              || !Array.isArray(registro.dependenciasDestino)
              || registro.dependenciasDestino.indexOf(dependenciaEvento) === -1
              || (!administrador && dependenciaEvento !== perfil.dependencia)) {
              throw new Error("No tienes permiso para notificar este evento.");
            }
            var evento = (Array.isArray(listaEventos) ? listaEventos : []).find(function(item) {
              return item && item.dependencia === dependenciaEvento;
            });
            if (!evento) throw new Error("No se encontró el evento confirmado para esta dependencia.");
            var fechaEvento = tipo === "recibida" ? evento.fechaRecepcion : evento.fechaRechazo;
            etapa = "enviando el correo a " + registro.dependencia;
            var resultadoCorreo = enviarCorreoDependencia(
              tipo,
              registro,
              registro.dependencia,
              idRegistro + ":" + dependenciaEvento + ":" + fechaEvento,
              fechaEvento,
              dependenciaEvento
            );
            if (resultadoCorreo === "sent") enviados++;
            else if (resultadoCorreo === "already-sent") duplicados++;
            else omitidos.push(registro.dependencia);
          }
        } else {
          throw new Error("El tipo de notificación no está permitido.");
        }

        return ContentService.createTextOutput(JSON.stringify({
          version: EMAIL_NOTIFICATIONS_VERSION,
          status: "success",
          sent: enviados,
          alreadySent: duplicados,
          skipped: omitidos
        })).setMimeType(ContentService.MimeType.JSON);
      } catch (error) {
        return ContentService.createTextOutput(JSON.stringify({
          version: EMAIL_NOTIFICATIONS_VERSION,
          status: "error",
          stage: etapa,
          message: error.message || String(error)
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    // ACCIÓN 2: GUARDAR NUEVO ARCHIVO EN DRIVE CON MIMETYPE DINÁMICO
    etapaSolicitud = "decodificando el archivo";
    var decoded = Utilities.base64Decode(data.archivoBase64);
    
    // Recibe el mimeType desde el frontend; si no viene, usa "application/pdf" por defecto
    var mimeType = data.mimeType || "application/pdf";
    var blob = Utilities.newBlob(decoded, mimeType, data.nombreArchivo);
    var folder = DriveApp.getFolderById(FOLDER_ID);
    var file;

    // Convierte automáticamente los documentos Word a PDF antes de conservarlos.
    if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      || String(data.nombreArchivo || "").toLowerCase().endsWith(".docx")) {
      etapaSolicitud = "convirtiendo el documento Word a PDF";
      var documentoTemporal = null;
      try {
        documentoTemporal = Drive.Files.create({
          name: String(data.nombreArchivo || "documento")
            .replace(/\.docx$/i, ""),
          mimeType: "application/vnd.google-apps.document",
          parents: [folder.getId()]
        }, blob, { fields: "id" });
        var urlExportacionPdf = "https://www.googleapis.com/drive/v3/files/"
          + encodeURIComponent(documentoTemporal.id)
          + "/export?mimeType=application%2Fpdf&alt=media";
        var respuestaPdf = UrlFetchApp.fetch(urlExportacionPdf, {
          method: "get",
          headers: {
            Authorization: "Bearer " + ScriptApp.getOAuthToken()
          },
          muteHttpExceptions: true
        });
        var codigoExportacion = respuestaPdf.getResponseCode();
        if (codigoExportacion !== 200) {
          throw new Error(
            "Google Drive respondió HTTP " + codigoExportacion
              + " al exportar el documento a PDF: "
              + respuestaPdf.getContentText().slice(0, 300)
          );
        }
        var pdfBlob = respuestaPdf.getBlob();
        var nombrePdf = String(data.nombreArchivo || "documento")
          .replace(/\.docx$/i, "") + ".pdf";
        pdfBlob.setContentType("application/pdf");
        pdfBlob.setName(nombrePdf);
        file = folder.createFile(pdfBlob);
      } finally {
        if (documentoTemporal && documentoTemporal.id) {
          DriveApp.getFileById(documentoTemporal.id).setTrashed(true);
        }
      }
    } else {
      etapaSolicitud = "guardando el archivo en Google Drive";
      file = folder.createFile(blob);
    }

    if (data.action === "uploadManagementPdf") {
      etapaSolicitud = "registrando el PDF en la biblioteca de gestión";
      try {
        file.setDescription(MANAGEMENT_PDF_LIBRARY_MARKER);
      } catch (errorDescripcion) {
        file.setTrashed();
        throw new Error("No fue posible registrar el PDF en la biblioteca de gestión: " + errorDescripcion.message);
      }
    }

    if (data.action === "uploadCitizenPdf" || data.action === "uploadReceptionPdf") {
      etapaSolicitud = "asociando el PDF al radicado";
      try {
        file.setDescription("PQRS_RADICADO_UPLOAD:" + data.uploadId);
      } catch (errorDescripcionCiudadano) {
        file.setTrashed();
        throw new Error("No fue posible registrar la carga del PDF: " + errorDescripcionCiudadano.message);
      }
    }
    
    etapaSolicitud = "configurando el acceso al archivo";
    try {
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    } catch (sharingError) {
      Logger.log("No se pudo cambiar el permiso de compartir: " + sharingError.toString());
    }
    
    return ContentService.createTextOutput(JSON.stringify({
      "status": "success",
      "url": file.getUrl(),
      "uploadId": String(data.uploadId || "")
    })).setMimeType(ContentService.MimeType.JSON);
    
  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({
      version: EMAIL_NOTIFICATIONS_VERSION,
      "status": "error",
      stage: etapaSolicitud,
      "message": error.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  }
}