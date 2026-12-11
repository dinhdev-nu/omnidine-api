import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { isValidOperatingHours } from 'src/modules/restaurants/domain/operating-hours';
import { UpdateRestaurantDto } from 'src/modules/restaurants/dto/update-restaurant.dto';

describe('Restaurant display hours', () => {
  it.each(
    [
      [],
      [{ day: 0, is_closed: true }],
      [{ day: 6, is_closed: false, open_time: '00:00', close_time: '23:59' }],
      [
        { day: 0, is_closed: true },
        { day: 1, is_closed: false, open_time: '08:00', close_time: '22:00' },
      ],
    ].map((schedule) => ({ schedule })),
  )('accepts an optional display schedule $schedule', ({ schedule }) => {
    expect(isValidOperatingHours(schedule)).toBe(true);
  });

  it.each(
    [
      null,
      {},
      [{ day: 7, is_closed: true }],
      [{ day: '1', is_closed: true }],
      [{ day: 1, is_closed: 'false' }],
      [{ day: 1, is_closed: false }],
      [{ day: 1, is_closed: false, open_time: '22:00', close_time: '08:00' }],
      [{ day: 1, is_closed: false, open_time: '08:00', close_time: '08:00' }],
      [{ day: 1, is_closed: false, open_time: '24:00', close_time: '25:00' }],
      [{ day: 1, is_closed: false, open_time: '8:00', close_time: '22:00' }],
      [{ day: 1, is_closed: true, open_time: null }],
      [
        { day: 1, is_closed: true },
        { day: 1, is_closed: false, open_time: '08:00', close_time: '22:00' },
      ],
    ].map((schedule) => ({ schedule })),
  )('rejects an invalid schedule $schedule', ({ schedule }) => {
    expect(isValidOperatingHours(schedule)).toBe(false);
  });

  it('rejects unknown nested fields and preserves nullable hours and zero rates at the DTO boundary', async () => {
    const pipe = createValidationPipe();
    await expect(
      pipe.transform(
        {
          name: 'Updated',
          operating_hours: [{ day: 1, is_closed: true, timezone: 'UTC' }],
        },
        { type: 'body', metatype: UpdateRestaurantDto },
      ),
    ).rejects.toMatchObject({
      errorCode: 'VALIDATION_001',
    });
    await expect(
      pipe.transform(
        {
          operating_hours: null,
          tax_rate: 0,
          service_charge_rate: 0.123456,
        },
        { type: 'body', metatype: UpdateRestaurantDto },
      ),
    ).resolves.toMatchObject({
      operating_hours: null,
      tax_rate: 0,
      service_charge_rate: 0.123456,
    });
    await expect(
      pipe.transform(
        { tax_rate: 0.1234567 },
        {
          type: 'body',
          metatype: UpdateRestaurantDto,
        },
      ),
    ).rejects.toMatchObject({ errorCode: 'VALIDATION_001' });
  });
});
