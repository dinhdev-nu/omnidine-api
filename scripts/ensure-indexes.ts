import 'reflect-metadata';
import { mongo } from 'mongoose';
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
import type { LocalCommandOptions } from './local-environment';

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

async function replaceRetiredTableIndexes(database: mongo.Db): Promise<void> {
  if (!(await database.listCollections({ name: 'tables' }, { nameOnly: true }).hasNext())) return;
  const tables = database.collection('tables');
  const indexes = await tables.indexes();
  const qr = indexes.find((index) => index.name === 'qr_code_1');
  if (qr?.sparse === true) {
    if (
      Object.keys(qr.key).length !== 1 ||
      qr.key.qr_code !== 1 ||
      qr.unique !== true ||
      qr.partialFilterExpression !== undefined
    )
      throw new Error('The retired Table QR index has an unexpected definition; it was preserved.');
    const invalidQr = await tables.countDocuments({
      $or: [
        { $expr: { $ne: [{ $type: '$qr_code' }, 'string'] } },
        {
          qr_code: {
            $not: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
          },
        },
      ],
    });
    if (invalidQr > 0)
      throw new Error('Table records require valid QR values before the QR index can be replaced.');
  }
  const number = indexes.find((index) => index.name === 'restaurant_id_1_table_number_1');
  if (number?.partialFilterExpression) {
    const partial = number.partialFilterExpression;
    const field: unknown = partial.table_number;
    if (
      Object.keys(number.key).length !== 2 ||
      number.key.restaurant_id !== 1 ||
      number.key.table_number !== 1 ||
      number.unique !== true ||
      number.sparse === true ||
      Object.keys(partial).length !== 1 ||
      typeof field !== 'object' ||
      field === null ||
      Object.keys(field).length !== 1 ||
      !('$type' in field) ||
      field.$type !== 'string'
    )
      throw new Error(
        'The retired Table number index has an unexpected definition; it was preserved.',
      );
    const invalidNumber = await tables.countDocuments({
      $expr: {
        $or: [
          { $ne: [{ $type: '$restaurant_id' }, 'objectId'] },
          { $ne: [{ $type: '$table_number' }, 'string'] },
        ],
      },
    });
    if (invalidNumber > 0)
      throw new Error(
        'Table records require restaurant IDs and numbers before replacing the index.',
      );
  }
  // Validate both definitions and existing records before replacing either retired index.
  if (qr?.sparse === true) {
    await tables.dropIndex('qr_code_1');
    await tables.createIndex({ qr_code: 1 }, { unique: true });
  }
  if (number?.partialFilterExpression) {
    await tables.dropIndex('restaurant_id_1_table_number_1');
    await tables.createIndex({ restaurant_id: 1, table_number: 1 }, { unique: true });
  }
}

async function removeRetiredPaymentIndexes(database: mongo.Db): Promise<void> {
  const payments = database.collection('payments');
  const retired: Readonly<Record<string, Record<string, number>>> = {
    idx_payment_expires: { status: 1, expires_at: 1 },
    idx_payment_order: { order_id: 1 },
    idx_payment_status: { restaurant_id: 1, status: 1 },
    idx_payment_method: { restaurant_id: 1, method: 1 },
    idx_payment_date: { restaurant_id: 1, created_at: 1 },
  };
  const indexes = await payments.indexes();
  const removable: string[] = [];
  for (const index of indexes) {
    if (!index.name || !Object.hasOwn(retired, index.name)) continue;
    const expected = retired[index.name];
    if (
      !expected ||
      JSON.stringify(index.key) !== JSON.stringify(expected) ||
      index.unique === true ||
      index.sparse === true ||
      index.partialFilterExpression !== undefined ||
      index.expireAfterSeconds !== undefined
    )
      throw new Error('A retired Payment index has an unexpected definition; it was preserved.');
    removable.push(index.name);
  }
  // Target constraints already exist before removing obsolete non-unique lookup indexes.
  for (const name of removable) await payments.dropIndex(name);
}

export async function ensureIndexes(options: LocalCommandOptions): Promise<void> {
  const environment = await loadLocalEnvironment(options);
  const client = createMongoClient(environment);
  try {
    await client.connect();
    await assertMongoPrimary(client, environment);
    const database = client.db(environment.target.database);
    await replaceRetiredTableIndexes(database);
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

    await removeRetiredPaymentIndexes(database);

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
