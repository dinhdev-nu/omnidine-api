import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Types } from 'mongoose';
import { EmailDto } from 'src/modules/auth/dto/email.dto';
import type { MenuCategory } from 'src/modules/menu/persistence/menu-category.schema';
import type { MenuItem } from 'src/modules/menu/persistence/menu-item.schema';
import type { Order } from 'src/modules/orders/persistence/order.schema';
import type { Payment } from 'src/modules/payments/persistence/payment.schema';
import type { Restaurant } from 'src/modules/restaurants/persistence/restaurant.schema';
import type { Membership } from 'src/modules/staff/persistence/membership.schema';
import type { Table } from 'src/modules/tables/persistence/table.schema';
import type { User } from 'src/modules/users/persistence/user.schema';
import { bootstrapAdmin, localUser, seedPassword } from './bootstrap-admin';
import {
  loadLocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';
import { demoMenu } from './seed-menu';
import { demoOrders } from './seed-orders';

const DAY = 86_400_000;
const EXTRA_EMAIL = 'staff-extra@omnidine.test';
const PENDING_EMAIL = 'pending@omnidine.test';
const LOCKED_EMAIL = 'locked@omnidine.test';

export function demoEmails(values: Readonly<Record<string, string>>): {
  ownerA: string;
  ownerB: string;
  staffA: string;
  staffB: string;
} {
  const used = new Set(['admin@omnidine.test', EXTRA_EMAIL, PENDING_EMAIL, LOCKED_EMAIL]);
  function resolve(key: string, fallback: string): string {
    const email = values[key] ?? fallback;
    const dto = plainToInstance(EmailDto, { email });
    if (validateSync(dto).length || used.has(dto.email))
      throw new Error(`Set a valid, distinct email for ${key}.`);
    used.add(dto.email);
    return dto.email;
  }
  return {
    ownerA: resolve('OMNIDINE_SEED_OWNER_A_EMAIL', 'owner-a@omnidine.test'),
    ownerB: resolve('OMNIDINE_SEED_OWNER_B_EMAIL', 'owner-b@omnidine.test'),
    staffA: resolve('OMNIDINE_SEED_STAFF_A_EMAIL', 'staff@omnidine.test'),
    staffB: resolve('OMNIDINE_SEED_STAFF_B_EMAIL', 'staff-b@omnidine.test'),
  };
}

function venue(code: 'A1' | 'A2' | 'B1', ownerId: Types.ObjectId, createdAt: Date) {
  const restaurant: Restaurant = {
    _id: new Types.ObjectId(),
    owner_id: ownerId,
    name: `OmniDine ${code}`,
    slug: `demo-${code.toLowerCase()}`,
    address: { A1: '12 Nguyễn Huệ', A2: '36 Lê Lợi', B1: '18 Trần Hưng Đạo' }[code],
    city: 'TP Hồ Chí Minh',
    phone: null,
    description: { A1: 'Món Việt và cơm gia đình', A2: 'Bún bò Huế', B1: 'Cơm gà Hội An' }[code],
    logo_url: null,
    logo_public_id: null,
    operating_hours: null,
    is_published: true,
    accepts_orders: true,
    platform_status: 'active',
    platform_status_reason: null,
    platform_status_changed_by_user_id: null,
    platform_status_changed_at: null,
    tax_rate: code === 'B1' ? 0.08 : 0,
    service_charge_rate: code === 'B1' ? 0.05 : 0,
    deleted_at: null,
    __v: 0,
    created_at: createdAt,
    updated_at: createdAt,
  };
  return { restaurant, ...demoMenu(code, restaurant._id, createdAt) };
}

function membership(
  restaurant: Restaurant,
  userId: Types.ObjectId,
  status: Membership['status'],
  now: Date,
): Membership {
  const invitedAt = status === 'pending' ? now : restaurant.created_at;
  const respondedAt = status === 'pending' ? null : new Date(invitedAt.getTime() + DAY);
  const byOwner = status === 'pending' || status === 'inactive';
  return {
    _id: new Types.ObjectId(),
    restaurant_id: restaurant._id,
    user_id: userId,
    status,
    invited_at: invitedAt,
    responded_at: respondedAt,
    accepted_at: status === 'active' || status === 'inactive' ? respondedAt : null,
    status_changed_by_user_id: byOwner ? restaurant.owner_id : userId,
    __v: { pending: 0, active: 1, declined: 1, inactive: 2 }[status],
    created_at: invitedAt,
    updated_at: status === 'inactive' ? now : (respondedAt ?? invitedAt),
  };
}

type DemoActors = Record<
  'ownerA' | 'ownerB' | 'staffA' | 'staffB' | 'extra',
  Pick<User, '_id' | 'full_name'>
>;

export function demoTenants(
  actors: DemoActors,
  now: Date,
): {
  restaurants: Restaurant[];
  categories: MenuCategory[];
  items: MenuItem[];
  tables: Table[];
  memberships: Membership[];
  orders: Order[];
  payments: Payment[];
} {
  const { ownerA, ownerB, staffA, staffB, extra } = actors;
  const openedAt = new Date(now.getTime() - 35 * DAY);
  const a1 = venue('A1', ownerA._id, openedAt);
  const a2 = venue('A2', ownerA._id, new Date(now.getTime() - DAY));
  const b1 = venue('B1', ownerB._id, openedAt);
  const venues = [a1, a2, b1];
  const sales = demoOrders({ ...a1, cashier: staffA }, { ...b1, cashier: staffB }, now);
  return {
    restaurants: venues.map(({ restaurant }) => restaurant),
    categories: venues.flatMap(({ categories }) => categories),
    items: venues.flatMap(({ items }) => items),
    tables: venues.flatMap(({ tables }) => tables),
    memberships: [
      membership(a1.restaurant, staffA._id, 'active', now),
      membership(b1.restaurant, staffA._id, 'pending', now),
      membership(b1.restaurant, staffB._id, 'active', now),
      membership(a1.restaurant, staffB._id, 'declined', now),
      membership(a1.restaurant, extra._id, 'active', now),
      membership(b1.restaurant, extra._id, 'inactive', now),
    ],
    ...sales,
  };
}

async function main(): Promise<void> {
  const { profile } = parseLocalArguments(process.argv.slice(2));
  const environment = loadLocalEnvironment(profile);
  const credentials = { ...environment.values, ...process.env };
  const adminPassword = seedPassword('OMNIDINE_ADMIN_PASSWORD', credentials);
  const password = seedPassword('OMNIDINE_SEED_PASSWORD', credentials);
  if (password === adminPassword) throw new Error('Use a separate password for the local Admin.');
  const email = demoEmails(profile === 'demo' ? environment.values : {});

  const now = new Date();
  const joinedAt = new Date(now.getTime() - 36 * DAY);
  const [ownerA, ownerB, staffA, staffB, extra, pending, locked] = await Promise.all([
    localUser(email.ownerA, 'Owner A', password, joinedAt),
    localUser(email.ownerB, 'Owner B', password, joinedAt),
    localUser(email.staffA, 'Staff S', password, joinedAt),
    localUser(email.staffB, 'Staff B', password, joinedAt),
    localUser(EXTRA_EMAIL, 'Staff C', password, joinedAt),
    localUser(PENDING_EMAIL, 'User P', password, now),
    localUser(LOCKED_EMAIL, 'User L', password, joinedAt),
  ]);
  const fixtures = demoTenants({ ownerA, ownerB, staffA, staffB, extra }, now);
  await bootstrapAdmin(environment, adminPassword, async (db, session, adminId) => {
    const lockedAt = new Date();
    await db.collection<User>('users').insertMany(
      [
        ownerA,
        ownerB,
        staffA,
        staffB,
        extra,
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
    await db.collection('payments').insertMany(fixtures.payments, { session });
  });
  console.log(
    `${profile}: A1/A2/B1 ready with ${fixtures.orders.length} orders and ${fixtures.payments.length} payments.`,
  );
}

if (require.main === module) void main().catch(reportCommandFailure);
