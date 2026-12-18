export class EventHub {
  constructor() {
    this.clients = new Set();
    this.canReceive = new WeakMap();
  }

  subscribe(res, canReceive) {
    if (canReceive) this.canReceive.set(res, canReceive);
    this.clients.add(res);
    res.on("close", () => {
      this.clients.delete(res);
    });
  }

  broadcast(event, data = {}, van) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients) {
      try {
        if (!van || this.canReceive.get(res)?.(van)) res.write(payload);
      } catch {
        this.clients.delete(res);
      }
    }
  }
}
