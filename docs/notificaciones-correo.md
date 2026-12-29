# Notificaciones por correo

El sistema usa el Apps Script existente para enviar avisos de nuevas solicitudes, remisiones, recepciones y rechazos. Cada dependencia tiene el correo de destino configurado en `dependenciaNombreCorreo` de `apps-script/Code.gs`. La comparación ignora tildes y diferencias entre mayúsculas y minúsculas. Las cuentas Invitado y Administrador no son dependencias destinatarias. Ciudadano puede avisar sobre las solicitudes que él mismo radicó; no puede notificar ni consultar solicitudes de terceros.

## Publicar el Apps Script

1. En [Google Apps Script](https://script.google.com/home), abre el proyecto existente que usa la aplicación para archivos y verifica que su implementación coincida con `GOOGLE_SCRIPT_URL` en `js/config/firebase-config.js`.
2. Reemplaza el contenido de `Code.gs` por el de `apps-script/Code.gs` y guarda.
3. En **Servicios**, pulsa **Agregar un servicio** y agrega **Drive API** (versión 3). Si el proyecto de Apps Script usa un proyecto de Google Cloud estándar, habilita también Google Drive API en ese proyecto.
4. En **Implementar > Gestionar implementaciones**, edita la implementación de tipo **Aplicación web**, selecciona **Ejecutar como: yo**, conserva el acceso que usa la aplicación y publica una nueva versión.
5. Autoriza los permisos de Drive y los demás permisos que Google solicite.

La acción de correo requiere una sesión válida de Firebase. El Apps Script valida el perfil y vuelve a leer los registros con el token de Firebase antes de enviar; solo los destinatarios configurados en `dependenciaNombreCorreo` reciben esos avisos. El correo incluye un aviso destacado que cambia según la gestión (solicitud, remisión, recepción o rechazo), además de los datos del radicado; identifica claramente la dependencia destinataria y, en remisiones, recepciones y rechazos, quién remite, recibe o rechaza y cuál es la dependencia de origen. Estos avisos no adjuntan archivos.

Al cargar una respuesta se pueden seleccionar hasta 10 PDF, de máximo 30 MB cada uno. La persona funcionaria debe elegir entre **Solo evidencia** y **Enviar al ciudadano**. La evidencia queda disponible en la consulta pública, sin enviar correo. El envío solo se habilita cuando la preferencia del ciudadano es Correo; en ese caso se adjuntan todos los PDF, con un límite total de 25 MB. El Apps Script valida nuevamente el permiso, la preferencia, la opción guardada y que los archivos estén en la carpeta de Drive de la aplicación.

El escudo del correo usa `assets/images/escudo-alcaldia-sin-fondo.png`, optimizado con fondo transparente. Para que aparezca, publica ese archivo en Vercel junto con la aplicación.

## Radicación automática del buzón Contáctenos

El Apps Script también puede revisar cada cinco minutos el buzón de Contáctenos. Por cada correo nuevo recibido en la bandeja de entrada crea una PQRS pendiente de gestión de canal Virtual en Ventanilla Única, consume la misma secuencia anual de radicados de entrada (`R-AAAA-NNNNN`) y envía al remitente un acuse HTML con el escudo y el número asignado. Tras completar el procesamiento y el acuse, marca ese mensaje como leído, excepto cuando el remitente pertenece a `@arjona-bolivar.gov.co`; los mensajes automáticos omitidos y los procesamientos fallidos también permanecen sin leer. Si el asunto o el cuerpo contiene la palabra «tránsito» (con o sin tilde), reenvía el mensaje a `pqrstransito@arjona-bolivar.gov.co`, salvo que esa dirección ya figure en Para, Cc o Cco del correo original. Si contiene «juzgado» y no contiene «tránsito», reenvía el mensaje únicamente a las direcciones entre `juridica@arjona-bolivar.gov.co` y `notificacionjudicial@arjona-bolivar.gov.co` que no figuren ya en Para, Cc o Cco del original. Si el correo original ya iba dirigido a ambas dependencias, no se reenvía a ninguna; se registran los destinatarios detectados para evitar duplicados. Estos nuevos pendientes se muestran a la cuenta Marcela, configurada para el canal Virtual; los registros anteriores no se reclasifican. El asunto y el cuerpo de texto del correo quedan en el registro. Los adjuntos PDF válidos se guardan en la carpeta de Drive de la aplicación y sus enlaces aparecen tanto en la tarjeta de **Pendientes por gestionar** como en el detalle del radicado. Si el correo no trae ningún PDF válido, el sistema crea un PDF con el remitente, asunto, fecha y cuerpo del mensaje y lo asocia al radicado. Los otros tipos de adjuntos no se copian a Drive. Marcela puede archivar los correos informativos desde pendientes con **Archivar para conocimiento**; pasan al archivo visible en esa misma pantalla, conservando el radicado, PDF y auditoría de quién/cuándo se archivó, sin remitirlos a una dependencia. Los mensajes automáticos y los enviados por el mismo buzón se omiten. Solo se empiezan a procesar mensajes recibidos después de instalar el activador.

Para habilitarlo:

1. Abre el proyecto de Apps Script usando la cuenta que controla el buzón de Contáctenos y publica la versión actual de `Code.gs` y `appsscript.json`.
2. En el proyecto de Apps Script, agrega **Drive API v2** desde **Servicios +** (el código usa `Drive.Files.insert`) y confirma que la **Google Drive API** y **Cloud Firestore API** estén habilitadas en el proyecto de Google Cloud asociado. Concede a la cuenta que ejecuta el activador permiso para leer y escribir los documentos de Firestore del proyecto `pqrsalcaldiaarjona`.
3. En **Configuración del proyecto > Propiedades del script**, crea `CONTACTENOS_EMAIL` con la dirección exacta del buzón o alias que recibe las comunicaciones.
4. Ejecuta una vez `instalarTriggerCorreosContactenos` desde el editor de Apps Script y autoriza Gmail (lectura y modificación), Drive, Firestore y los activadores. El activador se ejecutará como la cuenta que lo instaló; esa cuenta debe poder enviar correo desde el remitente institucional configurado en Gmail.

La instalación establece el inicio del procesamiento en ese momento; no importa correos antiguos que ya estuvieran en la bandeja de entrada. La creación del radicado y el consecutivo se confirman juntos en una transacción de Firestore; si falla la generación del PDF o el envío del acuse, el siguiente ciclo intenta procesar el mismo correo sin asignar otro consecutivo. Tras habilitar Drive API, se puede ejecutar `procesarCorreosContactenos` manualmente para reintentar de inmediato.

## Publicar reglas de Firestore

Desde la raíz del proyecto:

```powershell
firebase deploy --only firestore:rules --project pqrsalcaldiaarjona
```

Las reglas permiten a la dependencia destinataria leer un radicado remitido a ella, necesario para validar y notificar recepciones y rechazos.
