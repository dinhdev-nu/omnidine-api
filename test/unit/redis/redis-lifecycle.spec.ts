import { ConfigService } from '@nestjs/config';
import { AppConfigService } from 'src/config/config.service';
import { RedisService } from 'src/infrastructure/redis/redis.service';

function createService(): RedisService {
  return new RedisService(
    new AppConfigService(
      new ConfigService({
        app: { shutdownTimeoutMs: 100 },
        database: {
          redisHost: '127.0.0.1',
          redisPort: 6379,
          redisDb: 0,
          connectTimeoutMs: 100,
          redisCommandTimeoutMs: 100,
        },
      }),
    ),
  );
}

describe('Redis shutdown lifecycle', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('waits for the end event after QUIT resolves before completing shutdown', async () => {
    const service = createService();
    jest.spyOn(service.client, 'quit').mockResolvedValue('OK');
    const disconnect = jest.spyOn(service.client, 'disconnect').mockImplementation(() => undefined);
    let finished = false;
    const closing = service.onApplicationShutdown().then(() => {
      finished = true;
    });

    await jest.advanceTimersByTimeAsync(0);
    expect(finished).toBe(false);
    expect(disconnect).not.toHaveBeenCalled();
    service.client.emit('end');
    await closing;
    expect(finished).toBe(true);
    expect(disconnect).toHaveBeenCalled();
    expect(service.client.listenerCount('end')).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('forces disconnect at the deadline when the end event never arrives', async () => {
    const service = createService();
    jest.spyOn(service.client, 'quit').mockResolvedValue('OK');
    const disconnect = jest.spyOn(service.client, 'disconnect').mockImplementation(() => undefined);
    const closing = service.onApplicationShutdown();

    await jest.advanceTimersByTimeAsync(100);
    await closing;
    expect(disconnect).toHaveBeenCalled();
    expect(service.client.listenerCount('end')).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
});
