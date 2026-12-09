// Порти: що ядру потрібно від зовнішнього світу. Ядро залежить лише від цих
// описів, а не від конкретної БД чи логера; реалізації передає той, хто створює сервіс.
//
// ReviewStore (сховище відгуків):
//   countByTour(tourId: number): Promise<number>
//   listByTour({ tourId, limit, offset }): Promise<ReviewRow[]>   // нові першими
//   insert({ tourId, userName, rating, comment, createdAt }): Promise<{ id: number }>
// TourLookup (довідник турів):
//   exists(tourId: number): Promise<boolean>
// Clock (годинник):
//   now(): Date
// Logger (необов'язковий):
//   info(message: string): void
const PORT_METHODS = {
  store: ['countByTour', 'listByTour', 'insert'],
  tours: ['exists'],
  clock: ['now'],
};

// Ловить помилку складання одразу, а не в момент першого запиту
const assertPorts = (ports) => {
  for (const [name, methods] of Object.entries(PORT_METHODS)) {
    const port = ports[name];
    if (!port) throw new TypeError(`Не передано залежність "${name}"`);
    for (const method of methods) {
      if (typeof port[method] !== 'function') {
        throw new TypeError(`Залежність "${name}" не має методу ${method}()`);
      }
    }
  }
};

module.exports = { assertPorts };
