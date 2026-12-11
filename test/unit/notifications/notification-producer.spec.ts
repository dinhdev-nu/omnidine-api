import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';
import { AuthNotificationProducer } from 'src/modules/auth/notifications/auth-notification.producer';

describe('notification producer dependency boundary', () => {
  const data = {
    email: 'boundary@omnidine.test',
    otp: '123456',
    ttl: 60,
    userId: new Types.ObjectId(),
  };
  const config = new AppConfigService(
    new ConfigService({ database: { redisCommandTimeoutMs: 1000 } }),
  );

  afterEach(() => jest.useRealTimers());

  it('bounds an enqueue that cannot settle instead of hanging the HTTP caller', async () => {
    jest.useFakeTimers();
    const producer = new AuthNotificationProducer(
      { add: jest.fn(() => new Promise<never>(() => undefined)) },
      config,
    );
    const result = expect(producer.sendMailOTP(data)).rejects.toMatchObject({
      errorCode: 'INTERNAL_001',
      details: { reason: 'DEPENDENCY_UNAVAILABLE' },
    });
    await jest.advanceTimersByTimeAsync(1000);
    await result;
    expect(jest.getTimerCount()).toBe(0);
  });

  it('maps a provider error to a sanitized 503 and clears its deadline', async () => {
    jest.useFakeTimers();
    const producer = new AuthNotificationProducer(
      { add: jest.fn(() => Promise.reject(new Error('redis://private:secret@host'))) },
      config,
    );
    await expect(producer.sendMailOTP(data)).rejects.toMatchObject({
      message: 'Notification service is unavailable.',
      errorCode: 'INTERNAL_001',
    });
    expect(jest.getTimerCount()).toBe(0);
  });
});
