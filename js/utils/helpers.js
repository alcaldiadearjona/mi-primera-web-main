// CÁLCULO DINÁMICO DE FESTIVOS EN COLOMBIA (Ley Emiliani)
export function calcularPascua(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

export function siguienteLunes(fecha) {
  const res = new Date(fecha);
  const diaSemana = res.getDay();
  if (diaSemana !== 1) {
    const diasHastaLunes = (8 - diaSemana) % 7;
    res.setDate(res.getDate() + diasHastaLunes);
  }
  return res;
}

export function formatearIso(fecha) {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const d = String(fecha.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function estaDentroDeUltimosDias(fecha, dias, ahora = Date.now()) {
  const valor = String(fecha || '');
  const duracion = Number(dias) * 24 * 60 * 60 * 1000;
  if (!valor || !Number.isFinite(duracion) || duracion <= 0 || !Number.isFinite(ahora)) {
    return false;
  }

  const limite = ahora - duracion;
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return valor >= new Date(limite).toISOString().slice(0, 10);
  }

  const instante = Date.parse(valor);
  return Number.isFinite(instante) && instante >= limite;
}

export function formatearMayusculasIniciales(valor) {
  const partes = String(valor ?? '').split(
    /(https?:\/\/\S+|www\.\S+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,})/giu
  );
  return partes.map((parte, indice) => {
    if (indice % 2 === 1) return parte;
    return parte.toLocaleLowerCase('es-CO').replace(
      /(^|[^\p{L}\p{N}])(\p{L})/gu,
      (coincidencia, separador, letra) => `${separador}${letra.toLocaleUpperCase('es-CO')}`
    );
  }).join('');
}

export function formatearRadicadoEntrada(anio, numero) {
  return `R-${anio}-${String(numero).padStart(5, '0')}`;
}

export function compararRadicadosPendientes(a, b) {
  const orden = registro => {
    const coincidencia = String(registro.radicado || '').match(/^R-(\d{4})-(\d+)$/i);
    const anioRegistro = Number(registro.anio);
    const numeroRegistro = Number(registro.numeroSecuencia);
    return {
      anio: Number.isSafeInteger(anioRegistro) && anioRegistro > 0
        ? anioRegistro
        : Number(coincidencia?.[1]) || Number(String(registro.fechaRadicacion || '').slice(0, 4)) || Number.MAX_SAFE_INTEGER,
      numero: Number.isSafeInteger(numeroRegistro) && numeroRegistro > 0
        ? numeroRegistro
        : Number(coincidencia?.[2]) || Number.MAX_SAFE_INTEGER,
      radicado: String(registro.radicado || '')
    };
  };
  const ordenA = orden(a);
  const ordenB = orden(b);
  const ordenAnio = ordenA.anio - ordenB.anio;
  if (ordenAnio) return ordenAnio;

  if (a.sinNumeroRadicado || b.sinNumeroRadicado) {
    const fechaA = Date.parse(a.fechaHoraRadicacion || a.fechaRecepcion || a.fechaRadicacion || '');
    const fechaB = Date.parse(b.fechaHoraRadicacion || b.fechaRecepcion || b.fechaRadicacion || '');
    if (Number.isFinite(fechaA) && Number.isFinite(fechaB) && fechaA !== fechaB) {
      return fechaA - fechaB;
    }
  }

  return ordenA.numero - ordenB.numero
    || ordenA.radicado.localeCompare(ordenB.radicado, 'es')
    || String(a.id || '').localeCompare(String(b.id || ''));
}

export function requiereConfirmacionCompetencia(registro) {
  return Boolean(registro?.remisionOrigenId && !registro.fechaRecepcionCompetencia);
}

export function compararRadicadosPorConfirmacionYFecha(a, b) {
  const ordenConfirmacion = Number(requiereConfirmacionCompetencia(b))
    - Number(requiereConfirmacionCompetencia(a));
  if (ordenConfirmacion) return ordenConfirmacion;

  const fechaA = String(a.fechaRadicacion || '').slice(0, 10);
  const fechaB = String(b.fechaRadicacion || '').slice(0, 10);
  const ordenMes = fechaB.slice(0, 7).localeCompare(fechaA.slice(0, 7));
  if (ordenMes) return ordenMes;

  const obtenerPrioridadEstado = registro => {
    if (
      Array.isArray(registro.dependenciasRechazadas)
      && registro.dependenciasRechazadas.length
      && registro.estado === 'VIGENTE'
    ) {
      return 1;
    }
    const estado = evaluarEstadoAutomatico(
      registro.fechaVencimiento,
      registro.respuestaUrl,
      registro.otrosEstados,
      registro.estado || 'VIGENTE'
    );
    if (estado.clase === 'status-proximo') return 0;
    if (estado.texto === 'R. por C.') return 2;
    const esCerradoConCumplimiento = estado.texto === 'CERRADO'
      && Boolean(obtenerEtiquetaCumplimientoCierre(
        registro.fechaCargaRespuesta,
        registro.fechaVencimiento
      ));
    return esCerradoConCumplimiento ? 2 : 1;
  };
  const ordenPrioridadEstado = obtenerPrioridadEstado(a) - obtenerPrioridadEstado(b);
  if (ordenPrioridadEstado) return ordenPrioridadEstado;

  const ordenFecha = fechaB.localeCompare(fechaA);
  if (ordenFecha) return ordenFecha;

  const instanteA = Date.parse(a.fechaHoraRadicacion || a.fechaRadicacion || '');
  const instanteB = Date.parse(b.fechaHoraRadicacion || b.fechaRadicacion || '');
  return (Number.isFinite(instanteB) ? instanteB : 0)
    - (Number.isFinite(instanteA) ? instanteA : 0);
}

export function obtenerUrlHttpsSegura(valor) {
  if (typeof valor !== 'string' || !valor.trim()) return '';
  try {
    const url = new URL(valor);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function obtenerFestivosColombia(year) {
  const festivos = [];
  festivos.push(`${year}-01-01`); 
  festivos.push(`${year}-05-01`); 
  festivos.push(`${year}-07-20`); 
  festivos.push(`${year}-08-07`); 
  festivos.push(`${year}-12-08`); 
  festivos.push(`${year}-12-25`); 

  festivos.push(formatearIso(siguienteLunes(new Date(year, 0, 6))));   
  festivos.push(formatearIso(siguienteLunes(new Date(year, 2, 19))));  
  festivos.push(formatearIso(siguienteLunes(new Date(year, 5, 29))));  
  festivos.push(formatearIso(siguienteLunes(new Date(year, 7, 15))));  
  festivos.push(formatearIso(siguienteLunes(new Date(year, 9, 12))));  
  festivos.push(formatearIso(siguienteLunes(new Date(year, 10, 1))));  
  festivos.push(formatearIso(siguienteLunes(new Date(year, 10, 11)))); 

  const pascua = calcularPascua(year);
  
  const juevesSanto = new Date(pascua);
  juevesSanto.setDate(pascua.getDate() - 3);
  festivos.push(formatearIso(juevesSanto));

  const viernesSanto = new Date(pascua);
  viernesSanto.setDate(pascua.getDate() - 2);
  festivos.push(formatearIso(viernesSanto));

  const ascension = new Date(pascua);
  ascension.setDate(pascua.getDate() + 43);
  festivos.push(formatearIso(siguienteLunes(ascension)));

  const corpusChristi = new Date(pascua);
  corpusChristi.setDate(pascua.getDate() + 64);
  festivos.push(formatearIso(siguienteLunes(corpusChristi)));

  const sagradoCorazon = new Date(pascua);
  sagradoCorazon.setDate(pascua.getDate() + 71);
  festivos.push(formatearIso(siguienteLunes(sagradoCorazon)));

  return festivos;
}

export function sumarDiasHabilesColombia(fechaInicioStr, diasHabiles) {
  if (!fechaInicioStr) return "";
  let [anio, mes, dia] = fechaInicioStr.split('-').map(Number);
  let fecha = new Date(anio, mes - 1, dia);
  let diasAgregados = 0;

  while (diasAgregados < parseInt(diasHabiles)) {
    fecha.setDate(fecha.getDate() + 1);
    let anioActual = fecha.getFullYear();
    let festivosAnio = obtenerFestivosColombia(anioActual);

    let fechaIsoStr = formatearIso(fecha);
    let diaSemana = fecha.getDay();

    let esFinDeSemana = (diaSemana === 0 || diaSemana === 6);
    let esFestivo = festivosAnio.includes(fechaIsoStr);

    if (!esFinDeSemana && !esFestivo) {
      diasAgregados++;
    }
  }

  return formatearIso(fecha);
}

export function abreviarNombreDependencia(nombre) {
  const abreviaturas = {
    'Oficina de Gestion del Riesgo y Desastres': 'Of. Gestión del Riesgo',
    'Oficina Juridica': 'Of. Jurídica',
    'Despacho del Alcalde': 'Despacho Alcalde',
    'Talento Humano': 'Talento Humano',
    'Control Interno': 'Control Interno',
    'Secretaría de Transito y Transporte': 'S. Tránsito',
    'Gestion Social': 'Gestión Social',
    'Sisben': 'Sisbén'
  };
  if (abreviaturas[nombre]) return abreviaturas[nombre];
  return nombre.replace(/^Secretaría de\s+/, 'S. ').replace(/^Oficina de\s+/, 'Of. ');
}

export function obtenerEtiquetaCumplimientoCierre(fechaCierre, fechaVencimiento) {
  const esFechaIsoValida = fecha => {
    if (typeof fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
    const [anio, mes, dia] = fecha.split('-').map(Number);
    const valor = new Date(Date.UTC(anio, mes - 1, dia));
    return valor.getUTCFullYear() === anio
      && valor.getUTCMonth() === mes - 1
      && valor.getUTCDate() === dia;
  };
  if (!esFechaIsoValida(fechaCierre) || !esFechaIsoValida(fechaVencimiento)) return '';
  return fechaCierre <= fechaVencimiento ? 'Cerrado a Tiempo' : 'Cerrado Extemporaneo';
}

// EVALUACIÓN DE ESTADO AUTOMÁTICO (Filtro estricto para CERRADO)
export function evaluarEstadoAutomatico(fechaVencimientoStr, respuestaUrl = null, otrosEstados = null, estadoBase = null) {
  // 1. Convertir 'otrosEstados' a texto limpio para comparar de forma segura
  const otroEstadoTexto = otrosEstados 
    ? otrosEstados.toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase() 
    : "";

  // 2. Comprobar si realmente hay una URL válida de respuesta (debe ser un enlace web real)
  const tieneRespuestaValida = Boolean(
    respuestaUrl && 
    typeof respuestaUrl === 'string' && 
    respuestaUrl.trim().startsWith('http')
  );

  const esParaConocimiento = otroEstadoTexto.includes("para conocimiento");
  const noRequiereRespuesta = otroEstadoTexto.includes("no requiere respuesta");
  const estadoNormalizado = estadoBase
    ? estadoBase.toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase()
    : "";

  if (/^r\.\s*por\s*c\.$/.test(estadoNormalizado)) {
    return { texto: "R. por C.", clase: "status-cerrado" };
  }

  // 3. SOLO pasa a CERRADO si tiene una URL real o si se eligió una de las dos opciones explícitas
  if (tieneRespuestaValida || esParaConocimiento || noRequiereRespuesta) {
    return { texto: "CERRADO", clase: "status-cerrado" };
  }

  if (estadoNormalizado === "en tramite") {
    return { texto: "EN TRÁMITE", clase: "status-tramite" };
  }

  // 4. Si NO cumple ninguna de las 3, evalúa la fecha de vencimiento normalmente:
  if (!fechaVencimientoStr) return { texto: "VIGENTE", clase: "status-vigente" };

  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);

  let [anio, mes, dia] = fechaVencimientoStr.split('-').map(Number);
  const fechaVenc = new Date(anio, mes - 1, dia);
  fechaVenc.setHours(0, 0, 0, 0);

  const diferenciaDias = Math.round((fechaVenc - hoy) / (1000 * 60 * 60 * 24));

  if (diferenciaDias < 0) {
    return { texto: "EXTEMPORÁNEA", clase: "status-extemporanea" };
  } else if (diferenciaDias >= 0 && diferenciaDias <= 2) {
    return { texto: "PRÓXIMO A VENCER", clase: "status-proximo" };
  } else {
    return { texto: "VIGENTE", clase: "status-vigente" };
  }
}

export function obtenerRadicadosProximosAVencer(radicados) {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);

  return radicados
    .filter(radicado => typeof radicado.fechaVencimiento === 'string' && radicado.fechaVencimiento)
    .map(radicado => {
      const estado = evaluarEstadoAutomatico(
        radicado.fechaVencimiento,
        radicado.respuestaUrl,
        radicado.otrosEstados,
        radicado.estado
      );
      const [anio, mes, dia] = radicado.fechaVencimiento.split('-').map(Number);
      const fechaVencimiento = new Date(anio, mes - 1, dia);
      fechaVencimiento.setHours(0, 0, 0, 0);
      const diasRestantes = Math.round((fechaVencimiento - hoy) / (1000 * 60 * 60 * 24));

      return { radicado, estado, diasRestantes };
    })
    .filter(({ estado, diasRestantes }) => (
      estado.clase !== 'status-cerrado' && diasRestantes >= 0 && diasRestantes <= 2
    ))
    .map(({ radicado }) => ({
      radicado,
      estado: { texto: 'PRÓXIMO A VENCER', clase: 'status-proximo' }
    }))
    .sort((a, b) => a.radicado.fechaVencimiento.localeCompare(b.radicado.fechaVencimiento));
}

export function convertirABase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result);
    reader.onerror = error => reject(error);
  });
}