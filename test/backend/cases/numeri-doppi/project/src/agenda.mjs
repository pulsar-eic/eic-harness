export const book = (store, vehicleId, day) => store.appointments.push({ vehicleId, day });
export const vehiclesOn = (store, day) => store.appointments.filter((item) => item.day === day).map(({ vehicleId }) => vehicleId);
