import * as https from 'https';
import * as net from 'net';
import * as tls from 'tls';

/**
 * Dependency-free proxy egress for the Baileys WebSocket connection.
 *
 * Meta rejects WhatsApp WS handshakes from datacenter IPs with
 * 405 Connection Failure. WHATSAPP_PROXY_URL routes the wss:// socket
 * through a (residential) proxy so the handshake reaches WhatsApp from
 * a clean IP.
 *
 * Supported formats:
 *   socks5://host:port
 *   socks5://user:pass@host:port
 *   http://host:port             (HTTP CONNECT tunnel)
 *   http://user:pass@host:port
 *   https://user:pass@host:port  (CONNECT over TLS to the proxy)
 *
 * Implements a minimal SOCKS5 client and HTTP CONNECT tunnel, then layers
 * TLS on top for the wss:// leg. No new npm dependencies.
 */

interface ProxyConfig {
  protocol: 'socks5' | 'http';
  secure: boolean;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export interface WhatsAppProxyAgent {
  agent: https.Agent;
  description: string;
}

const HANDSHAKE_TIMEOUT_MS = 20000;

export function parseProxyUrl(rawUrl: string): ProxyConfig | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const protocol = url.protocol.replace(':', '').toLowerCase();
  if (protocol === 'socks5' || protocol === 'socks') {
    return buildConfig('socks5', false, url);
  }
  if (protocol === 'http') {
    return buildConfig('http', false, url);
  }
  if (protocol === 'https') {
    return buildConfig('http', true, url);
  }
  return null;
}

function buildConfig(protocol: 'socks5' | 'http', secure: boolean, url: URL): ProxyConfig | null {
  const host = url.hostname;
  if (!host) {
    return null;
  }
  const defaultPort = secure ? 443 : protocol === 'socks5' ? 1080 : 8080;
  return {
    protocol,
    secure,
    host,
    port: Number(url.port || defaultPort),
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
  };
}

/**
 * Builds an https.Agent that tunnels WhatsApp WS traffic through the proxy
 * configured in WHATSAPP_PROXY_URL. Returns undefined when no (valid) proxy
 * is configured, leaving the direct connection behavior untouched.
 */
export function createWhatsAppProxyAgent(rawUrl?: string): WhatsAppProxyAgent | undefined {
  if (!rawUrl || !rawUrl.trim()) {
    return undefined;
  }
  const config = parseProxyUrl(rawUrl);
  if (!config) {
    return undefined;
  }
  const auth = config.username ? ' (auth)' : '';
  return {
    agent: new ProxyTunnelAgent(config),
    description: `${config.protocol}://${config.host}:${config.port}${auth}`,
  };
}

type TunnelCallback = (err: Error | null, tunnel?: net.Socket) => void;

class ProxyTunnelAgent extends https.Agent {
  constructor(private readonly proxy: ProxyConfig) {
    super({ keepAlive: false });
  }

  /**
   * Invoked by Node's https.request for the wss:// connection. Opens the
   * proxy tunnel ourselves and hands back a TLS socket riding on it.
   * Returning undefined signals Node to wait for the callback.
   */
  createConnection(options: any, callback?: (err: Error | null, socket?: any) => void): any {
    const host = String(options?.host || options?.hostname || '');
    const port = Number(options?.port || 443);
    this.openTunnel(host, port, (err, tunnel) => {
      if (err || !tunnel) {
        callback?.(err ?? new Error('proxy tunnel failed'));
        return;
      }
      const tlsSocket = tls.connect({
        socket: tunnel,
        host,
        port,
        servername: options?.servername || host,
        rejectUnauthorized: options?.rejectUnauthorized !== false,
        ALPNProtocols: options?.ALPNProtocols,
      });
      callback?.(null, tlsSocket);
    });
    return undefined;
  }

  private openTunnel(host: string, port: number, cb: TunnelCallback): void {
    if (!host) {
      cb(new Error('no target host for proxy tunnel'));
      return;
    }
    if (this.proxy.protocol === 'socks5') {
      this.socks5Tunnel(host, port, cb);
    } else {
      this.httpConnectTunnel(host, port, cb);
    }
  }

  private connectToProxy(cb: TunnelCallback): void {
    const socket: net.Socket = this.proxy.secure
      ? tls.connect({ host: this.proxy.host, port: this.proxy.port, servername: this.proxy.host })
      : net.connect({ host: this.proxy.host, port: this.proxy.port });
    socket.setTimeout(HANDSHAKE_TIMEOUT_MS);
    const cleanup = () => {
      socket.off('error', onError);
      socket.off('timeout', onTimeout);
      socket.off('connect', onConnect);
      socket.off('secureConnect', onConnect);
    };
    const onError = (err: Error) => {
      cleanup();
      socket.destroy();
      cb(err);
    };
    const onTimeout = () => onError(new Error('timeout connecting to proxy'));
    const onConnect = () => {
      cleanup();
      cb(null, socket);
    };
    socket.on('error', onError);
    socket.on('timeout', onTimeout);
    if (this.proxy.secure) {
      socket.on('secureConnect', onConnect);
    } else {
      socket.on('connect', onConnect);
    }
  }

  private socks5Tunnel(host: string, port: number, cb: TunnelCallback): void {
    this.connectToProxy((err, socket) => {
      if (err || !socket) {
        cb(err ?? new Error('proxy connect failed'));
        return;
      }

      let buffer = Buffer.alloc(0);
      let step: 'method' | 'auth' | 'reply-header' | 'reply-rest' = 'method';
      let restLength = 0;
      let done = false;

      const finish = (failErr: Error | null) => {
        if (done) {
          return;
        }
        done = true;
        socket.setTimeout(0);
        socket.removeAllListeners('data');
        socket.removeAllListeners('error');
        socket.removeAllListeners('timeout');
        if (failErr) {
          socket.destroy();
          cb(failErr);
        } else {
          cb(null, socket);
        }
      };

      socket.on('error', (e) => finish(e));
      socket.on('timeout', () => finish(new Error('SOCKS5 handshake timeout')));

      socket.on('data', (chunk: Buffer) => {
        if (done) {
          return;
        }
        buffer = Buffer.concat([buffer, chunk]);

        if (step === 'method') {
          if (buffer.length < 2) {
            return;
          }
          if (buffer[0] !== 0x05) {
            finish(new Error('invalid SOCKS5 greeting reply'));
            return;
          }
          const method = buffer[1];
          buffer = buffer.subarray(2);
          if (method === 0x02 && this.proxy.username !== undefined) {
            const user = Buffer.from(this.proxy.username, 'utf8');
            const pass = Buffer.from(this.proxy.password ?? '', 'utf8');
            socket.write(Buffer.concat([
              Buffer.from([0x05, user.length]),
              user,
              Buffer.from([pass.length]),
              pass,
            ]));
            step = 'auth';
            return;
          }
          if (method !== 0x00) {
            finish(new Error(`SOCKS5 proxy refused auth (method 0x${method.toString(16)})`));
            return;
          }
          this.sendSocksConnect(socket, host, port);
          step = 'reply-header';
          return;
        }

        if (step === 'auth') {
          if (buffer.length < 2) {
            return;
          }
          if (buffer[0] !== 0x05 || buffer[1] !== 0x00) {
            finish(new Error('SOCKS5 username/password auth rejected'));
            return;
          }
          buffer = buffer.subarray(2);
          this.sendSocksConnect(socket, host, port);
          step = 'reply-header';
          return;
        }

        if (step === 'reply-header') {
          if (buffer.length < 4) {
            return;
          }
          if (buffer[0] !== 0x05) {
            finish(new Error('invalid SOCKS5 connect reply'));
            return;
          }
          if (buffer[1] !== 0x00) {
            finish(new Error(`SOCKS5 connect failed (code 0x${buffer[1].toString(16)})`));
            return;
          }
          const atyp = buffer[3];
          if (atyp === 0x01) {
            restLength = 4 + 2;
          } else if (atyp === 0x04) {
            restLength = 16 + 2;
          } else if (atyp === 0x03) {
            if (buffer.length < 5) {
              return;
            }
            restLength = 1 + buffer[4] + 2;
          } else {
            finish(new Error(`unknown SOCKS5 address type 0x${atyp.toString(16)}`));
            return;
          }
          buffer = buffer.subarray(4);
          step = 'reply-rest';
        }

        if (step === 'reply-rest') {
          if (buffer.length < restLength) {
            return;
          }
          finish(null);
        }
      });

      const methods = this.proxy.username !== undefined ? [0x00, 0x02] : [0x00];
      socket.write(Buffer.from([0x05, methods.length, ...methods]));
    });
  }

  private sendSocksConnect(socket: net.Socket, host: string, port: number): void {
    const hostBuf = Buffer.from(host, 'utf8');
    socket.write(Buffer.concat([
      Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
      hostBuf,
      Buffer.from([(port >> 8) & 0xff, port & 0xff]),
    ]));
  }

  private httpConnectTunnel(host: string, port: number, cb: TunnelCallback): void {
    this.connectToProxy((err, socket) => {
      if (err || !socket) {
        cb(err ?? new Error('proxy connect failed'));
        return;
      }

      let buffer = Buffer.alloc(0);
      let done = false;

      const finish = (failErr: Error | null) => {
        if (done) {
          return;
        }
        done = true;
        socket.setTimeout(0);
        socket.removeAllListeners('data');
        socket.removeAllListeners('error');
        socket.removeAllListeners('timeout');
        if (failErr) {
          socket.destroy();
          cb(failErr);
        } else {
          cb(null, socket);
        }
      };

      socket.on('error', (e) => finish(e));
      socket.on('timeout', () => finish(new Error('HTTP CONNECT handshake timeout')));

      socket.on('data', (chunk: Buffer) => {
        if (done) {
          return;
        }
        buffer = Buffer.concat([buffer, chunk]);
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) {
          if (buffer.length > 8192) {
            finish(new Error('proxy CONNECT response too large'));
          }
          return;
        }
        const statusLine = buffer.subarray(0, headerEnd).toString('utf8').split('\r\n')[0] || '';
        const match = /^HTTP\/\d\.\d (\d{3})/.exec(statusLine);
        if (!match) {
          finish(new Error(`invalid proxy CONNECT response: ${statusLine}`));
          return;
        }
        const status = Number(match[1]);
        if (status < 200 || status >= 300) {
          finish(new Error(`proxy CONNECT rejected with status ${status}`));
          return;
        }
        finish(null);
      });

      const auth = this.proxy.username !== undefined
        ? `Proxy-Authorization: Basic ${
          Buffer.from(`${this.proxy.username}:${this.proxy.password ?? ''}`, 'utf8').toString('base64')
        }\r\n`
        : '';
      socket.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${auth}\r\n`);
    });
  }
}
