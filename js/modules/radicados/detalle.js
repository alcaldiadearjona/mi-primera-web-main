import { datosRadicados, dependenciaActual, establecerDependenciaActual } from '../../data/radicados.js';
import { esFuncionario, esInvitado, obtenerDependenciaSesion } from '../auth/roles.js';
import { renderizarTablaRadicados } from './tabla.js';

let ultimaBusquedaRadicados = '';

export function abrirDependencia(nombreDep) {
  if (esInvitado()) return;
  if (esFuncionario() && nombreDep !== obtenerDependenciaSesion()) {
    alert('No tienes permiso para consultar esta dependencia.');
    return;
  }
  establecerDependenciaActual(nombreDep);
  document.body.classList.add('detail-view-open');
  document.getElementById('pantallaInicio').style.display = 'none';
  document.getElementById('vista-dependencias').style.display = 'none';
  document.getElementById('pantallaDependencia').style.display = 'block';
  const tituloDependencia = document.getElementById('tituloDependenciaDetalle');
  tituloDependencia.textContent = nombreDep;
  const periodoActual = document.getElementById('periodoActual');
  if (periodoActual) {
    const ahora = new Date();
    periodoActual.dateTime = ahora.toISOString().slice(0, 10);
    periodoActual.textContent = new Intl.DateTimeFormat('es-CO', {
      month: 'long',
      year: 'numeric'
    }).format(ahora).replace(/^./, character => character.toLocaleUpperCase('es-CO'));
  }

  const tarjetaDependencia = Array.from(document.querySelectorAll('#contenedorDependencias .dep-card'))
    .find(card => card.querySelector('h3')?.textContent.trim() === nombreDep);
  const iconoDependencia = tarjetaDependencia?.querySelector('.dep-card-icon');
  if (iconoDependencia) {
    const iconoTitulo = document.createElement('i');
    iconoTitulo.className = 'detail-dependency-icon';
    iconoTitulo.setAttribute('aria-hidden', 'true');
    iconoDependencia.classList.forEach(className => {
      if (className.startsWith('bi-')) iconoTitulo.classList.add(className);
    });
    iconoTitulo.style.setProperty('--dep-accent', getComputedStyle(iconoDependencia).color);
    tituloDependencia.prepend(iconoTitulo);
  }

  // Limpiar campos de búsqueda y filtros al entrar
  const inputBuscar = document.getElementById('inputBuscar');
  const selectAno = document.getElementById('filtroAno');
  const selectMes = document.getElementById('filtroMes');
  if (inputBuscar) inputBuscar.value = "";
  ultimaBusquedaRadicados = '';

  let lista = datosRadicados[nombreDep] || [];
  const fechasDisponibles = lista
    .map(registro => String(registro.fechaRadicacion || '').slice(0, 10))
    .filter(fecha => /^\d{4}-\d{2}-\d{2}$/.test(fecha))
    .sort();
  const ultimaFecha = fechasDisponibles[fechasDisponibles.length - 1] || '';
  if (selectAno) {
    selectAno.value = ultimaFecha
      ? ultimaFecha.slice(0, 4)
      : String(new Date().getFullYear());
  }
  if (selectMes) selectMes.value = ultimaFecha ? ultimaFecha.slice(5, 7) : '';
  
  // Ordenar automáticamente del más reciente al más antiguo
  lista.sort((a, b) => new Date(b.fechaRadicacion) - new Date(a.fechaRadicacion));

  renderizarTablaRadicados(lista, 'cuerpoTablaExclusiva', false);
}

window.abrirDependencia = abrirDependencia;

window.aplicarFiltrosRadicados = async function() {
  if (!dependenciaActual) return;

  const textoBusqueda = document.getElementById('inputBuscar')?.value.toLowerCase().trim() || "";
  const filtroAno = document.getElementById('filtroAno');
  const filtroMes = document.getElementById('filtroMes');
  if (!textoBusqueda && ultimaBusquedaRadicados && filtroMes && !filtroMes.value) {
    const anoSeleccionado = filtroAno?.value || '';
    const fechasDisponibles = (datosRadicados[dependenciaActual] || [])
      .map(registro => String(registro.fechaRadicacion || '').slice(0, 10))
      .filter(fecha => /^\d{4}-\d{2}-\d{2}$/.test(fecha))
      .filter(fecha => !anoSeleccionado || fecha.startsWith(`${anoSeleccionado}-`))
      .sort();
    const ultimaFecha = fechasDisponibles[fechasDisponibles.length - 1];
    if (ultimaFecha) {
      if (filtroAno && !anoSeleccionado) filtroAno.value = ultimaFecha.slice(0, 4);
      filtroMes.value = ultimaFecha.slice(5, 7);
    }
  }
  ultimaBusquedaRadicados = textoBusqueda;
  const anoSeleccionado = filtroAno?.value || "";
  const mesSeleccionado = filtroMes?.value || "";
  try {
    const { cargarDatosDesdeFirebase } = await import('../../services/radicados.js');
    const cargado = await cargarDatosDesdeFirebase({
      ano: anoSeleccionado,
      mes: mesSeleccionado,
      forzar: false,
      actualizarVista: false
    });
    if (!cargado) return;
  } catch (error) {
    console.error('No fue posible cargar el periodo de radicados seleccionado:', error);
    alert(`No fue posible consultar los radicados del periodo: ${error.message}`);
    return;
  }

  let lista = datosRadicados[dependenciaActual] || [];

  lista = lista.filter(reg => {
    // Detectar el nombre del funcionario sin importar cómo se llame la clave
    const nombreFuncionario = reg.funcionario || reg.funcionarioAsignado || reg.responsable || reg.asignadoA || "";
    
    // Detectar la petición o asunto sin importar cómo se llame la clave en el objeto
    const textoPeticion = reg.peticion || reg.asunto || reg.detalle || reg.observacion || "";

    // 1. Filtrar por texto (Radicado, Remitente, Funcionario o Petición/Asunto)
    const coincideTexto = textoBusqueda === "" || 
      (reg.radicado && reg.radicado.toLowerCase().includes(textoBusqueda)) || 
      (reg.remitente && reg.remitente.toLowerCase().includes(textoBusqueda)) ||
      (nombreFuncionario && nombreFuncionario.toLowerCase().includes(textoBusqueda)) ||
      (textoPeticion && textoPeticion.toLowerCase().includes(textoBusqueda));

    if (!coincideTexto) return false;

    // 2. Filtrar por Fecha (Año y Mes de F. Radicación)
    if (anoSeleccionado || mesSeleccionado) {
      if (!reg.fechaRadicacion) return false;
      const partes = reg.fechaRadicacion.split('-'); // [YYYY, MM, DD]
      const anoReg = partes[0];
      const mesReg = partes[1];

      const cumpleAno = anoSeleccionado ? anoReg === anoSeleccionado : true;
      const cumpleMes = mesSeleccionado ? mesReg === mesSeleccionado : true;

      return cumpleAno && cumpleMes;
    }

    return true;
  });

  // Ordenar los resultados del más reciente al más antiguo
  lista.sort((a, b) => new Date(b.fechaRadicacion) - new Date(a.fechaRadicacion));

  renderizarTablaRadicados(lista);

  // SI HAY BÚSQUEDA O FILTROS ACTIVOS: Expandir automáticamente los meses para mostrar los registros
  if (textoBusqueda !== "" || anoSeleccionado !== "" || mesSeleccionado !== "") {
    const botonesMes = document.querySelectorAll('#cuerpoTablaExclusiva tr button[aria-expanded]');
    botonesMes.forEach(boton => {
      boton.setAttribute('aria-expanded', 'true');
      const icon = boton.querySelector('i');
      if (icon) {
        icon.classList.remove('bi-chevron-right');
        icon.classList.add('bi-chevron-down');
      }
      const monthGroupRow = boton.closest('tr');
      let nextRow = monthGroupRow?.nextElementSibling;
      while (nextRow?.classList.contains('month-record-row')) {
        nextRow.hidden = false;
        nextRow = nextRow.nextElementSibling;
      }
    });
  }
};

window.toggleMonthGroup = function(button) {
  const expanded = button.getAttribute('aria-expanded') === 'true';
  const monthGroupRow = button.closest('tr');
  const tbody = monthGroupRow?.parentElement;
  if (!tbody) return;

  let nextRow = monthGroupRow.nextElementSibling;
  while (nextRow?.classList.contains('month-record-row')) {
    nextRow.hidden = expanded;
    nextRow = nextRow.nextElementSibling;
  }

  button.setAttribute('aria-expanded', String(!expanded));
  const icon = button.querySelector('i');
  if (icon) {
    icon.classList.toggle('bi-chevron-down', !expanded);
    icon.classList.toggle('bi-chevron-right', expanded);
  }
};
