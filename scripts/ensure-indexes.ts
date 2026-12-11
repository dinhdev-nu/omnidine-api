import 'reflect-metadata';
import { UserSessionSchema } from 'src/modules/auth/persistence/user-session.schema';
import { MenuCategorySchema } from 'src/modules/menu/persistence/menu-category.schema';
import { MenuItemSchema } from 'src/modules/menu/persistence/menu-item.schema';
import { OrderSchema } from 'src/modules/orders/persistence/order.schema';
import { RestaurantSchema } from 'src/modules/restaurants/persistence/restaurant.schema';
import { MembershipSchema } from 'src/modules/staff/persistence/membership.schema';
import { UserSchema } from 'src/modules/users/persistence/user.schema';
import {
  assertMongoPrimary,
  createMongoClient,
  loadLocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';
import type { LocalCommandOptions } from './local-environment';

const INDEXES = [
  { collection: 'users', schema: UserSchema },
  { collection: 'user_sessions', schema: UserSessionSchema },
  { collection: 'restaurants', schema: RestaurantSchema },
  { collection: 'staff', schema: MembershipSchema },
  { collection: 'menu_categories', schema: MenuCategorySchema },
  { collection: 'menu_items', schema: MenuItemSchema },
  { collection: 'orders', schema: OrderSchema },
];

export async function ensureIndexes(options: LocalCommandOptions): Promise<void> {
  const environment = await loadLocalEnvironment(options);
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

    // The retired HR field must not enforce uniqueness on the new membership records.
    const staff = database.collection('staff');
    const retired = (await staff.indexes()).find(
      (index) => index.name === 'restaurant_id_1_employee_code_1',
    );
    if (retired) {
      const partial = retired.partialFilterExpression;
      if (
        Object.keys(retired.key).length !== 2 ||
        retired.key.restaurant_id !== 1 ||
        retired.key.employee_code !== 1 ||
        retired.unique !== true ||
        !partial ||
        Object.keys(partial).length !== 1 ||
        partial.deleted_at !== null
      ) {
        throw new Error('The retired Staff index has an unexpected definition; it was preserved.');
      }
      await staff.dropIndex('restaurant_id_1_employee_code_1');
      console.log(`${environment.profile}: removed the retired Staff employee-code index.`);
    }
    console.log(`${environment.profile}: indexes for implemented features are ready.`);
  } finally {
    await client.close();
  }
}

if (require.main === module)
  void ensureIndexes(parseLocalArguments(process.argv.slice(2))).catch(reportCommandFailure);
