const CUENTAS_FUNCIONARIO = {
  gobierno: { dependencia: 'Secretaría de Gobierno', email: 'gobierno@arjona-bolivar.gov.co' },
  planeacion: { dependencia: 'Secretaría de Planeación', email: 'planeacion@arjona-bolivar.gov.co' },
  gestionriesgo: { dependencia: 'Oficina de Gestion del Riesgo y Desastres', email: 'riesgos@arjona-bolivar.gov.co' },
  desarrollosocial: { dependencia: 'Oficina de Desarrollo Social', email: 'desarrollosocial@arjona-bolivar.gov.co' },
  salud: { dependencia: 'Secretaría de Salud', email: 'salud@arjona-bolivar.gov.co' },
  controlinterno: { dependencia: 'Control Interno', email: 'controlinterno@arjona-bolivar.gov.co' },
  juridica: { dependencia: 'Oficina Juridica', email: 'juridica@arjona-bolivar.gov.co' },
  despachoalcalde: { dependencia: 'Despacho del Alcalde', email: 'alcaldia@arjona-bolivar.gov.co' },
  umata: { dependencia: 'Secretaría de Umata', email: 'umata@arjona-bolivar.gov.co' },
  educacion: { dependencia: 'Secretaría de Educación', email: 'educacion@arjona-bolivar.gov.co' },
  hacienda: { dependencia: 'Secretaría de Hacienda', email: 'hacienda@arjona-bolivar.gov.co' },
  sisben: { dependencia: 'Sisben', email: 'sisben@arjona-bolivar.gov.co' },
  talentohumano: { dependencia: 'Talento Humano', email: 'talentohumano@arjona-bolivar.gov.co' },
  transito: { dependencia: 'Secretaría de Transito y Transporte', email: 'direcciondetransito@arjona-bolivar.gov.co' },
  danielamartin: { dependencia: 'Secretaría de Transito y Transporte', email: 'daniela.martin@usuarios.pqrsalcaldiaarjona.invalid', funcionarioAsignado: 'Daniela Martin' },
  yohanabarreto: { dependencia: 'Secretaría de Transito y Transporte', email: 'yohana.barreto@usuarios.pqrsalcaldiaarjona.invalid', funcionarioAsignado: 'Yohana Barreto' },
  snaiderllerena: { dependencia: 'Secretaría de Transito y Transporte', email: 'snaider.llerena@usuarios.pqrsalcaldiaarjona.invalid', funcionarioAsignado: 'Snaider Llerena' },
  ricardoperea: { dependencia: 'Secretaría de Transito y Transporte', email: 'ricardo.perea@usuarios.pqrsalcaldiaarjona.invalid', funcionarioAsignado: 'Ricardo Perea' },
  nidiarios: { dependencia: 'Secretaría de Transito y Transporte', email: 'nidia.rios@usuarios.pqrsalcaldiaarjona.invalid', funcionarioAsignado: 'Nidia Rios' },
  mariacfacetti: { dependencia: 'Secretaría de Transito y Transporte', email: 'maria.c.facetti@usuarios.pqrsalcaldiaarjona.invalid', funcionarioAsignado: 'Maria C. Facetti' },
  gestionsocial: { dependencia: 'Gestion Social', email: 'gestionsocialalcaldiaarjona@gmail.com' }
};

const CORREO_ADMINISTRADOR = 'majodabel19@gmail.com';
const CORREO_INVITADO = 'invitado@pqrsalcaldiaarjona.firebaseapp.com';
const CUENTAS_ADMINISTRADOR_ADICIONALES = {
  bridis: 'bridis@usuarios.pqrsalcaldiaarjona.invalid',
  licth: 'licth@usuarios.pqrsalcaldiaarjona.invalid',
  marcela: 'marcela@usuarios.pqrsalcaldiaarjona.invalid'
};
const CANALES_PENDIENTES_POR_ADMIN = {
  bridis: 'Presencial',
  licth: 'Presencial',
  marcela: 'Virtual'
};
let perfilSesion = null;
let usuarioSesion = null;

export function obtenerCredencialLogin(usuario) {
  const nombreUsuario = String(usuario || '').trim().toLowerCase();
  if (nombreUsuario === 'admin') {
    return {
      email: CORREO_ADMINISTRADOR,
      rol: 'administrador',
      dependencia: ''
    };
  }
  if (nombreUsuario === 'invitado') {
    return {
      email: CORREO_INVITADO,
      rol: 'invitado',
      dependencia: ''
    };
  }
  if (Object.prototype.hasOwnProperty.call(CUENTAS_ADMINISTRADOR_ADICIONALES, nombreUsuario)) {
    return {
      email: CUENTAS_ADMINISTRADOR_ADICIONALES[nombreUsuario],
      rol: 'administrador',
      dependencia: ''
    };
  }
  const usuarioFuncionario = Object.keys(CUENTAS_FUNCIONARIO).find(
    nombre => nombre === nombreUsuario || CUENTAS_FUNCIONARIO[nombre].email === nombreUsuario
  );
  if (usuarioFuncionario) {
    const cuenta = CUENTAS_FUNCIONARIO[usuarioFuncionario];
    return {
      email: cuenta.email,
      rol: 'funcionario',
      dependencia: cuenta.dependencia,
      ...(cuenta.funcionarioAsignado
        ? { funcionarioAsignado: cuenta.funcionarioAsignado }
        : {})
    };
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nombreUsuario)) {
    return {
      email: nombreUsuario,
      rol: 'administrador',
      dependencia: ''
    };
  }
  return null;
}

export function obtenerCredencialPorCorreo(correo) {
  const correoNormalizado = String(correo || '').trim().toLowerCase();
  if (correoNormalizado === CORREO_ADMINISTRADOR) {
    return { email: CORREO_ADMINISTRADOR, rol: 'administrador', dependencia: '' };
  }
  if (correoNormalizado === CORREO_INVITADO) {
    return { email: CORREO_INVITADO, rol: 'invitado', dependencia: '' };
  }
  const usuarioAdministradorAdicional = Object.keys(CUENTAS_ADMINISTRADOR_ADICIONALES).find(
    nombre => CUENTAS_ADMINISTRADOR_ADICIONALES[nombre] === correoNormalizado
  );
  if (usuarioAdministradorAdicional) {
    return obtenerCredencialLogin(usuarioAdministradorAdicional);
  }
  const usuario = Object.keys(CUENTAS_FUNCIONARIO).find(
    nombre => CUENTAS_FUNCIONARIO[nombre].email === correoNormalizado
  );
  return usuario ? obtenerCredencialLogin(usuario) : null;
}

export function perfilCoincideCredencial(perfil, credencial, rolElegido = '') {
  if (credencial) {
    return perfil?.rol === credencial.rol
      && (!credencial.dependencia || perfil.dependencia === credencial.dependencia)
      && (!credencial.funcionarioAsignado
        || perfil.funcionarioAsignado === credencial.funcionarioAsignado)
      && (!rolElegido || perfil.rol === rolElegido);
  }
  return perfil?.rol === 'administrador'
    && (!rolElegido || rolElegido === 'administrador');
}

export function establecerSesionUsuario(usuario, perfil) {
  usuarioSesion = usuario;
  perfilSesion = perfil;
}

export function limpiarSesionUsuario() {
  usuarioSesion = null;
  perfilSesion = null;
}

export function obtenerPerfilSesion() {
  return perfilSesion;
}

export function obtenerUsuarioSesion() {
  return usuarioSesion;
}

export function obtenerCanalPendientesSesion() {
  const correo = String(usuarioSesion?.email || '').trim().toLowerCase();
  const cuenta = Object.keys(CUENTAS_ADMINISTRADOR_ADICIONALES).find(
    nombre => CUENTAS_ADMINISTRADOR_ADICIONALES[nombre] === correo
  );
  return cuenta ? CANALES_PENDIENTES_POR_ADMIN[cuenta] || '' : '';
}

export function esControlInterno() {
  return perfilSesion?.rol === 'funcionario'
    && perfilSesion.dependencia === 'Control Interno';
}

export function esJuridica() {
  return perfilSesion?.rol === 'funcionario'
    && perfilSesion.dependencia === 'Oficina Juridica';
}

export function esAdministrador() {
  return perfilSesion?.rol === 'administrador' || esControlInterno();
}

export function esFuncionario() {
  return perfilSesion?.rol === 'funcionario' && !esControlInterno();
}

export function puedeConsultarPQRSFPendientes() {
  return esAdministrador() && !esControlInterno();
}

export function puedeAgregarObservacionesDestinatario() {
  return perfilSesion?.rol === 'funcionario'
    && perfilSesion.dependencia === 'Secretaría de Planeación';
}

export function esInvitado() {
  return perfilSesion?.rol === 'invitado';
}

export function esCiudadano() {
  return perfilSesion?.rol === 'ciudadano';
}

export function puedeGestionarIAS() {
  return esAdministrador() || esJuridica();
}

export function puedeConsultarIAS() {
  return esAdministrador() || esFuncionario();
}

export function puedeEditarRadicado(registro) {
  return esAdministrador()
    || (registro?.coleccion === 'radicadosIAS' && puedeGestionarIAS());
}

export function puedeGestionarRadicado(dependencia) {
  return esAdministrador()
    || (esFuncionario() && dependencia === obtenerDependenciaSesion());
}

export function obtenerDependenciaSesion() {
  return esFuncionario() ? perfilSesion.dependencia : '';
}

export function obtenerFuncionarioAsignadoSesion() {
  return esFuncionario()
    ? String(perfilSesion.funcionarioAsignado || '').trim()
    : '';
}
