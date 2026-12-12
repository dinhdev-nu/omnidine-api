import 'reflect-metadata';
import { UserSessionSchema } from 'src/modules/auth/persistence/user-session.schema';
import { MenuCategorySchema } from 'src/modules/menu/persistence/menu-category.schema';
import { MenuItemSchema } from 'src/modules/menu/persistence/menu-item.schema';
import { OrderSchema } from 'src/modules/orders/persistence/order.schema';
import { PaymentSchema } from 'src/modules/payments/persistence/payment.schema';
import { RestaurantSchema } from 'src/modules/restaurants/persistence/restaurant.schema';
import { MembershipSchema } from 'src/modules/staff/persistence/membership.schema';
import { UserSchema } from 'src/modules/users/persistence/user.schema';
import { TableSchema } from 'src/modules/tables/persistence/table.schema';
import {
  assertMongoPrimary,
  createMongoClient,
  loadLocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';
import type { LocalEnvironment } from './local-environment';

const INDEXES = [
  { collection: 'users', schema: UserSchema },
  { collection: 'user_sessions', schema: UserSessionSchema },
  { collection: 'restaurants', schema: RestaurantSchema },
  { collection: 'staff', schema: MembershipSchema },
  { collection: 'menu_categories', schema: MenuCategorySchema },
  { collection: 'menu_items', schema: MenuItemSchema },
  { collection: 'orders', schema: OrderSchema },
  { collection: 'tables', schema: TableSchema },
  { collection: 'payments', schema: PaymentSchema },
];

export async function ensureIndexes(environment: LocalEnvironment): Promise<void> {
  const client = createMongoClient(environment);
  try {
    await client.connect();
    await assertMongoPrimary(client, environment);
    const database = client.db(environment.target.database);
    for (const { collection, schema } of INDEXES) {
      for (const [key, settings] of schema.indexes()) {
        const fields: Record<string, 1 | -1> = {};
        for (const [field, direction] of Object.entries(key)) {
          if (direction !== 1 && direction !== -1)
            throw new Error('An unsupported index direction requires an explicit migration.');
          fields[field] = direction;
        }
        await database.collection(collection).createIndex(fields, {
          ...settings,
          unique: Array.isArray(settings.unique) ? settings.unique[0] : (settings.unique ?? false),
        });
      }
    }

    console.log(`${environment.profile}: indexes for ${INDEXES.length} collections are ready.`);
  } finally {
    await client.close();
  }
}

async function main(): Promise<void> {
  const { profile } = parseLocalArguments(process.argv.slice(2));
  await ensureIndexes(loadLocalEnvironment(profile));
}

if (require.main === module) void main().catch(reportCommandFailure);
