import { createConnection, createServer } from 'node:net';
import type { Socket } from 'node:net';

// This proxy owns only ephemeral sockets; it never alters the test Redis server.
export class RedisFaultProxy {
  private readonly sockets = new Set<Socket>();
  private readonly server = createServer((socket) => {
    const upstream = createConnection({ host: this.targetHost, port: this.targetPort });
    this.track(socket);
    this.track(upstream);
    socket.on('error', () => upstream.destroy());
    upstream.on('error', () => socket.destroy());
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  private listeningPort = 0;

  constructor(
    private readonly targetHost: string,
    private readonly targetPort: number,
  ) {}

  get port(): number {
    if (!this.listeningPort) throw new Error('The test proxy has not started.');
    return this.listeningPort;
  }

  async start(): Promise<void> {
    if (this.server.listening) return;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error);
      this.server.once('error', onError);
      this.server.listen(this.listeningPort, '127.0.0.1', () => {
        this.server.off('error', onError);
        const address = this.server.address();
        if (!address || typeof address === 'string') {
          reject(new Error('The test proxy did not receive a TCP port.'));
          return;
        }
        this.listeningPort = address.port;
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    const closed = this.server.listening
      ? new Promise<void>((resolve, reject) => {
          this.server.close((error) => (error ? reject(error) : resolve()));
        })
      : Promise.resolve();
    for (const socket of this.sockets) socket.destroy();
    await closed;
  }

  private track(socket: Socket): void {
    this.sockets.add(socket);
    socket.once('close', () => this.sockets.delete(socket));
  }
}
