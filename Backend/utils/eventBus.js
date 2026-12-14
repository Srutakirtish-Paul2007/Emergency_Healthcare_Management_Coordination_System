const EventEmitter = require('node:events');

/**
 * Shared internal event bus decoupling `eme_book` from `drv_dispatch`.
 * Supports awaiting registered async handlers deterministically.
 */
class AsyncEventBus extends EventEmitter {
  constructor() {
    super();
    this.asyncHandlers = new Map();
  }

  onAsync(eventName, handler) {
    if (!this.asyncHandlers.has(eventName)) {
      this.asyncHandlers.set(eventName, []);
    }
    this.asyncHandlers.get(eventName).push(handler);
  }

  async emitAsync(eventName, payload) {
    this.emit(eventName, payload);
    const handlers = this.asyncHandlers.get(eventName) || [];
    for (const fn of handlers) {
      await fn(payload);
    }
  }
}

module.exports = new AsyncEventBus();
