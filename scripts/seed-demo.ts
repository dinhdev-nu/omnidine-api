import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import type { MenuCategory } from 'src/modules/menu/persistence/menu-category.schema';
import type { MenuItem } from 'src/modules/menu/persistence/menu-item.schema';
import { fingerprintPosOrder } from 'src/modules/orders/domain/order-fingerprint';
import { calculateOrderTotals } from 'src/modules/orders/domain/order-totals';
import { orderNumber } from 'src/modules/orders/order-number';
import type { Order } from 'src/modules/orders/persistence/order.schema';
import type { Restaurant } from 'src/modules/restaurants/persistence/restaurant.schema';
import type { Membership } from 'src/modules/staff/persistence/membership.schema';
import type { Table } from 'src/modules/tables/persistence/table.schema';
import type { User } from 'src/modules/users/persistence/user.schema';
import { bootstrapAdmin, localUser, seedPassword } from './bootstrap-admin';
import { parseLocalArguments, reportCommandFailure } from './local-environment';

function venue(
  code: string,
  ownerId: Types.ObjectId,
  menu: [string, number][],
  numbers: string[],
  now: Date,
) {
  const timestamps = { created_at: now, updated_at: now };
  const restaurant: Restaurant = {
    _id: new Types.ObjectId(),
    owner_id: ownerId,
    name: `OmniDine ${code}`,
    slug: `demo-${code.toLowerCase()}`,
    address: `Khu ${code}`,
    city: 'TP Hồ Chí Minh',
    phone: null,
    description: null,
    logo_url: null,
    logo_public_id: null,
    operating_hours: null,
    is_published: true,
    accepts_orders: true,
    platform_status: 'active',
    platform_status_reason: null,
    platform_status_changed_by_user_id: null,
    platform_status_changed_at: null,
    tax_rate: 0,
    service_charge_rate: 0,
    deleted_at: null,
    __v: 0,
    ...timestamps,
  };
  const category: MenuCategory = {
    _id: new Types.ObjectId(),
    restaurant_id: restaurant._id,
    name: `Thực đơn ${code}`,
    description: null,
    sort_order: 0,
    is_active: true,
    __v: 0,
    ...timestamps,
  };
  const items = menu.map<MenuItem>(([name, price], index) => ({
    _id: new Types.ObjectId(),
    restaurant_id: restaurant._id,
    category_id: category._id,
    name,
    description: null,
    base_price: price,
    image_url: null,
    image_public_id: null,
    is_available: true,
    sort_order: index,
    deleted_at: null,
    ...timestamps,
  }));
  const tables = numbers.map<Table>((number) => ({
    _id: new Types.ObjectId(),
    restaurant_id: restaurant._id,
    table_number: number,
    name: null,
    capacity: 4,
    notes: null,
    qr_code: randomUUID(),
    status: 'available',
    is_active: true,
    active_order_id: null,
    ...timestamps,
  }));
  return { restaurant, category, items, tables };
}

function takeaway(
  restaurant: Restaurant,
  actor: Types.ObjectId,
  item: MenuItem,
  quantity: number,
  now: Date,
): Order {
  const result = calculateOrderTotals({
    items: [{ unitPrice: item.base_price, quantity, status: 'pending' }],
    discount: { type: 'none', value: 0 },
    taxRate: restaurant.tax_rate,
    serviceChargeRate: restaurant.service_charge_rate,
  });
  if (!result.allowed) throw new Error('Invalid sample order totals.');
  const { totals } = result;
  return {
    _id: new Types.ObjectId(),
    restaurant_id: restaurant._id,
    order_number: orderNumber(now),
    order_type: 'takeaway',
    source: 'pos',
    request_id: randomUUID(),
    request_fingerprint: fingerprintPosOrder({
      actorId: actor.toHexString(),
      restaurantId: restaurant._id.toHexString(),
      orderType: 'takeaway',
      items: [{ menu_item_id: item._id.toHexString(), quantity }],
    }),
    table_id: null,
    table_snapshot: null,
    customer_name: null,
    customer_phone: null,
    notes: null,
    status: 'confirmed',
    payment_status: 'unpaid',
    payment_id: null,
    items: [
      {
        _id: new Types.ObjectId(),
        menu_item_id: item._id,
        item_name: item.name,
        quantity,
        unit_price: item.base_price,
        total_price: totals.subtotal,
        notes: null,
        status: 'pending',
        cancelled_by_user_id: null,
        cancelled_at: null,
        cancel_reason: null,
        updated_at: now,
      },
    ],
    subtotal: totals.subtotal,
    discount_type: 'none',
    discount_value: 0,
    discount_amount: totals.discountAmount,
    tax_rate: restaurant.tax_rate,
    service_charge_rate: restaurant.service_charge_rate,
    tax_amount: totals.taxAmount,
    service_charge_amount: totals.serviceChargeAmount,
    total_amount: totals.totalAmount,
    created_by_user_id: actor,
    confirmed_by_user_id: actor,
    confirmed_at: now,
    cancelled_by_user_id: null,
    cancelled_at: null,
    cancel_reason: null,
    discount_by_user_id: null,
    discount_reason: null,
    completed_at: null,
    __v: 0,
    created_at: now,
    updated_at: now,
  };
}

export function demoTenants(
  ownerA: Types.ObjectId,
  ownerB: Types.ObjectId,
  staff: Types.ObjectId,
  now: Date,
): {
  restaurants: Restaurant[];
  categories: MenuCategory[];
  items: MenuItem[];
  tables: Table[];
  memberships: Membership[];
  orders: Order[];
} {
  const a1 = venue(
    'A1',
    ownerA,
    [
      ['X', 50_000],
      ['Y', 30_000],
    ],
    ['T1', 'T2'],
    now,
  );
  const a2 = venue('A2', ownerA, [['Bún bò A2', 65_000]], ['A2-T1'], now);
  const b1 = venue('B1', ownerB, [['Cơm gà B1', 75_000]], ['B1-T1'], now);
  const venues = [a1, a2, b1];
  const invitation = { user_id: staff, invited_at: now, created_at: now, updated_at: now };
  return {
    restaurants: venues.map(({ restaurant }) => restaurant),
    categories: venues.map(({ category }) => category),
    items: venues.flatMap(({ items }) => items),
    tables: venues.flatMap(({ tables }) => tables),
    memberships: [
      {
        ...invitation,
        _id: new Types.ObjectId(),
        restaurant_id: a1.restaurant._id,
        status: 'active',
        accepted_at: now,
        responded_at: now,
        status_changed_by_user_id: staff,
        __v: 1,
      },
      {
        ...invitation,
        _id: new Types.ObjectId(),
        restaurant_id: b1.restaurant._id,
        status: 'pending',
        accepted_at: null,
        responded_at: null,
        status_changed_by_user_id: ownerB,
        __v: 0,
      },
    ],
    orders: [
      takeaway(a1.restaurant, ownerA, a1.items[0], 2, now),
      takeaway(a1.restaurant, staff, a1.items[1], 1, now),
    ],
  };
}

async function main(): Promise<void> {
  const options = parseLocalArguments(process.argv.slice(2));
  const adminPassword = seedPassword('OMNIDINE_ADMIN_PASSWORD');
  const password = seedPassword('OMNIDINE_SEED_PASSWORD');
  if (password === adminPassword) throw new Error('Use a separate password for the local Admin.');

  // Compute independent salts and immutable fixture IDs outside the retriable transaction.
  const now = new Date();
  const [ownerA, ownerB, staff, pending, locked] = await Promise.all([
    localUser('owner-a', 'Owner A', password, now),
    localUser('owner-b', 'Owner B', password, now),
    localUser('staff', 'Staff S', password, now),
    localUser('pending', 'User P', password, now),
    localUser('locked', 'User L', password, now),
  ]);
  const fixtures = demoTenants(ownerA._id, ownerB._id, staff._id, now);
  await bootstrapAdmin(options, adminPassword, async (db, session, adminId) => {
    const lockedAt = new Date();
    await db.collection<User>('users').insertMany(
      [
        ownerA,
        ownerB,
        staff,
        { ...pending, status: 'pending', email_verified_at: null },
        {
          ...locked,
          status: 'inactive',
          status_changed_by_user_id: adminId,
          status_changed_at: lockedAt,
          status_reason: 'Demo account lock',
          updated_at: lockedAt,
        },
      ],
      { session },
    );
    await db.collection('restaurants').insertMany(fixtures.restaurants, { session });
    await db.collection('staff').insertMany(fixtures.memberships, { session });
    await db.collection('menu_categories').insertMany(fixtures.categories, { session });
    await db.collection('menu_items').insertMany(fixtures.items, { session });
    await db.collection('tables').insertMany(fixtures.tables, { session });
    await db.collection('orders').insertMany(fixtures.orders, { session });
  });
  console.log(
    `${options.profile}: local Admin, users, A1/A2/B1, catalog, tables and orders are ready.`,
  );
}

if (require.main === module) void main().catch(reportCommandFailure);
