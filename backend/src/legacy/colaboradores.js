export function tieneVinculosColaborador(baseDatos, identificadorColaborador) {
  const coincideColaborador = (registro) =>
    registro?.employeeId === identificadorColaborador;

  return (
    (baseDatos.users || []).some(coincideColaborador) ||
    (baseDatos.assignments || []).some(coincideColaborador) ||
    (baseDatos.availabilityEvents || []).some(coincideColaborador) ||
    (baseDatos.notifications || []).some(coincideColaborador) ||
    (baseDatos.swapRequests || []).some(
      (solicitud) =>
        solicitud?.requesterEmployeeId === identificadorColaborador ||
        solicitud?.targetEmployeeId === identificadorColaborador,
    ) ||
    (baseDatos.absenceReplacementSuggestions || []).some(
      (sugerencia) =>
        sugerencia?.employeeId === identificadorColaborador ||
        sugerencia?.replacementFor === identificadorColaborador ||
        sugerencia?.replacementForId === identificadorColaborador,
    ) ||
    (baseDatos.planningSnapshots || []).some((version) =>
      (version?.assignments || []).some(coincideColaborador),
    )
  );
}
