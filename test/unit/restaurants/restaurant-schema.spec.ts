import { model, Types } from 'mongoose';
import {
  Restaurant,
  RestaurantSchema,
} from 'src/modules/restaurants/persistence/restaurant.schema';

const RestaurantModel = model<Restaurant>('RestaurantValidation', RestaurantSchema);

describe('Restaurant storage invariants', () => {
  it('accepts optional hours and Unicode limits without persisting currency/timezone settings', () => {
    const restaurant = new RestaurantModel({
      owner_id: new Types.ObjectId(),
      name: '😀'.repeat(150),
      slug: 'restaurant-validation',
      address: 'Test address',
      city: 'Test city',
    });
    expect(restaurant.validateSync()).toBeUndefined();
    expect(restaurant.operating_hours).toBeNull();
    expect(restaurant.is_published).toBe(false);
    expect(restaurant.accepts_orders).toBe(false);
    expect(restaurant.tax_rate).toBe(0);
    expect(restaurant.service_charge_rate).toBe(0);
    expect(restaurant.toObject()).not.toHaveProperty('currency');
    expect(restaurant.toObject()).not.toHaveProperty('timezone');
    restaurant.name += 'x';
    expect(restaurant.validateSync()?.errors).toHaveProperty('name');
  });

  it('rejects malformed schedules and rate precision even when a writer bypasses DTOs', () => {
    const restaurant = new RestaurantModel({
      owner_id: new Types.ObjectId(),
      name: 'Test',
      slug: 'restaurant-validation',
      address: 'Test address',
      city: 'Test city',
      tax_rate: 0.1234567,
      operating_hours: [{ day: 1, is_closed: false, open_time: '22:00', close_time: '08:00' }],
    });
    expect(Object.keys(restaurant.validateSync()?.errors ?? {}).sort()).toEqual([
      'operating_hours',
      'tax_rate',
    ]);
  });
});
