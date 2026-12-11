import { model } from 'mongoose';
import { User, UserSchema } from 'src/modules/users/persistence/user.schema';

const UserModel = model<User>('UnicodeUserValidation', UserSchema);

describe('User storage string limits', () => {
  it.each([
    ['😀'.repeat(120), '😀'.repeat(30)],
    [`${'a'.repeat(119)}\uFE0F`, `${'b'.repeat(29)}\uFE0E`],
  ])('enforces code-point limits even when a writer bypasses HTTP DTOs', (fullName, phone) => {
    const user = new UserModel({
      email: 'schema@omnidine.test',
      password_hash: 'unused-hash',
      full_name: ` ${fullName} `,
      phone,
    });
    expect(user.validateSync()).toBeUndefined();
    expect(user.full_name).toBe(fullName);
    user.full_name = `${fullName}x`;
    user.phone = `${phone}x`;
    expect(Object.keys(user.validateSync()?.errors ?? {}).sort()).toEqual(['full_name', 'phone']);
    user.full_name = fullName;
    user.phone = null;
    expect(user.validateSync()).toBeUndefined();
  });
});
